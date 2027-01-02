import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from database import get_db
from models import User
from models.site_traffic import SiteTrafficEventRecord
from routers.site_traffic import router
from security import create_access_token


class SiteTrafficRoutesTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        engine = create_engine(f"sqlite:///{Path(directory.name) / 'traffic.sqlite'}")
        self.addCleanup(engine.dispose)
        SiteTrafficEventRecord.__table__.create(engine)
        User.__table__.create(engine)
        with Session(engine) as session:
            session.add_all([
                User(username=name, email=f"{name}@example.com", hashed_password="unused")
                for name in ("neet821", "neet", "reader")
            ])
            session.commit()

        def sessions():
            with Session(engine) as session:
                yield session

        app = FastAPI()
        app.include_router(router)
        app.dependency_overrides[get_db] = sessions
        self.client = TestClient(app)
        self.addCleanup(self.client.close)

    def record(self, visitor_id, view_id, token=None):
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        return self.client.post(
            "/api/site-traffic",
            json={"visitor_id": visitor_id, "view_id": view_id},
            headers=headers,
        ).status_code

    def test_stats_start_empty_and_duplicate_event_is_idempotent(self):
        response = self.client.get("/api/site-traffic")
        self.assertEqual(response.json(), {"visitors": 0, "views": 0})
        self.assertEqual(response.headers["cache-control"], "no-store")

        view_id = str(uuid4())
        self.assertEqual(self.record(str(uuid4()), view_id), 204)
        self.assertEqual(self.record(str(uuid4()), view_id), 204)
        self.assertEqual(self.client.get("/api/site-traffic").json(), {"visitors": 1, "views": 1})

    def test_concurrent_views_are_counted_once_per_event_and_deduplicate_visitors(self):
        visitor, other_visitor = str(uuid4()), str(uuid4())
        view, second_view, third_view = str(uuid4()), str(uuid4()), str(uuid4())
        with ThreadPoolExecutor(max_workers=4) as executor:
            requests = [
                executor.submit(self.record, visitor, view),
                executor.submit(self.record, visitor, view),
                executor.submit(self.record, visitor, second_view),
                executor.submit(self.record, other_visitor, third_view),
            ]
        self.assertEqual([request.result() for request in requests], [204, 204, 204, 204])
        self.assertEqual(self.client.get("/api/site-traffic").json(), {"visitors": 2, "views": 3})

    def test_invalid_identifiers_are_rejected_without_writing(self):
        self.assertEqual(self.record("not-a-uuid", "also-not-a-uuid"), 422)
        self.assertEqual(self.client.get("/api/site-traffic").json(), {"visitors": 0, "views": 0})

    def test_owner_logins_do_not_add_visitors_or_views(self):
        visitor = str(uuid4())
        self.assertEqual(self.record(visitor, str(uuid4())), 204)
        for username in ("neet821", "neet"):
            token = create_access_token({"sub": username})
            self.assertEqual(self.record(visitor, str(uuid4()), token), 204)
            self.assertEqual(self.record(str(uuid4()), str(uuid4()), token), 204)
        self.assertEqual(self.client.get("/api/site-traffic").json(), {"visitors": 1, "views": 1})

        visitor_token = create_access_token({"sub": "reader"})
        self.assertEqual(self.record(str(uuid4()), str(uuid4()), visitor_token), 204)
        self.assertEqual(self.record(str(uuid4()), str(uuid4()), "invalid"), 401)
        self.assertEqual(self.client.get("/api/site-traffic").json(), {"visitors": 2, "views": 2})
