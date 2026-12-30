import asyncio
import sys
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import models  # noqa: E402
import schemas  # noqa: E402
import sync_room_crud  # noqa: E402
from database import Base  # noqa: E402
from routers import room_membership_routes, room_update_routes  # noqa: E402


class SyncRoomPermissionsTest(unittest.TestCase):
    def setUp(self):
        engine = create_engine(
            "sqlite:///:memory:",
            connect_args={"check_same_thread": False},
        )
        Base.metadata.create_all(bind=engine)
        self.Session = sessionmaker(autocommit=False, autoflush=False, bind=engine)
        self.db = self.Session()

        self.host = self.create_user("host", "host@example.com")
        self.member = self.create_user("member", "member@example.com")
        self.guest = self.create_user("guest", "guest@example.com")
        self.admin = self.create_user("admin", "admin@example.com", role="admin")

    def tearDown(self):
        self.db.close()

    def create_user(self, username, email, role="user"):
        user = models.User(
            username=username,
            email=email,
            hashed_password="unused",
            role=role,
        )
        self.db.add(user)
        self.db.commit()
        self.db.refresh(user)
        return user

    def create_room(self, control_mode="host_only"):
        return sync_room_crud.create_room(
            self.db,
            schemas.SyncRoomCreate(
                room_name="电影房",
                mode="url",
                control_mode=control_mode,
            ),
            self.host.id,
        )

    def test_owner_and_admin_can_manage_room(self):
        room = self.create_room()

        for action in ("delete_room", "change_media", "kick_member", "playback_control"):
            self.assertTrue(sync_room_crud.can_perform_room_action(self.db, room, self.host, action))
            self.assertTrue(sync_room_crud.can_perform_room_action(self.db, room, self.admin, action))

    def test_member_playback_depends_on_control_mode(self):
        host_only_room = self.create_room(control_mode="host_only")
        sync_room_crud.join_room(self.db, host_only_room.id, self.member.id)

        all_members_room = self.create_room(control_mode="all_members")
        sync_room_crud.join_room(self.db, all_members_room.id, self.member.id)

        self.assertFalse(
            sync_room_crud.can_perform_room_action(
                self.db, host_only_room, self.member, "playback_control"
            )
        )
        self.assertFalse(
            sync_room_crud.can_perform_room_action(
                self.db, host_only_room, self.member, "change_media"
            )
        )
        self.assertTrue(
            sync_room_crud.can_perform_room_action(
                self.db, all_members_room, self.member, "playback_control"
            )
        )
        self.assertTrue(
            sync_room_crud.can_perform_room_action(
                self.db, all_members_room, self.member, "change_media"
            )
        )

    def test_shared_playback_does_not_allow_members_to_change_permissions(self):
        room = self.create_room(control_mode="all_members")
        sync_room_crud.join_room(self.db, room.id, self.member.id)
        with self.assertRaises(HTTPException) as error:
            asyncio.run(room_update_routes.update_sync_room(
                room.id, schemas.SyncRoomUpdate(control_mode="host_only"), self.member, self.db
            ))
        self.assertEqual(error.exception.status_code, 403)
        self.assertEqual(room.control_mode, "all_members")

    def test_host_transfer_updates_room_and_notifies_members(self):
        room = self.create_room()
        sync_room_crud.join_room(self.db, room.id, self.member.id)
        request = schemas.TransferHostRequest(new_host_user_id=self.member.id)
        with patch.object(room_membership_routes.sio, "emit", new_callable=AsyncMock) as emit:
            result = asyncio.run(room_membership_routes.transfer_room_host(
                room.id, request, self.host, self.db
            ))
            self.assertEqual(result["new_host_id"], self.member.id)
            emit.assert_awaited_once_with("host_changed", {
                "room_id": room.id, "old_host_id": self.host.id,
                "new_host_id": self.member.id, "control_mode": "host_only",
            }, room=f"room_{room.id}")
        self.assertEqual(room.host_user_id, self.member.id)

    def test_guest_cannot_control_or_manage_room(self):
        room = self.create_room()

        for action in ("delete_room", "change_media", "kick_member", "playback_control"):
            self.assertFalse(sync_room_crud.can_perform_room_action(self.db, room, self.guest, action))


if __name__ == "__main__":
    unittest.main()
