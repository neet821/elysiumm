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
from models.site_traffic import SiteTrafficEventRecord
from routers.site_traffic import router


class SiteTrafficRoutesTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        engine = create_engine(f"sqlite:///{Path(directory.name) / 'traffic.sqlite'}")
        self.addCleanup(engine.dispose)
        SiteTrafficEventRecord.__table__.create(engine)

        def sessions():
            with Session(engine) as session:
                yield session

        app = FastAPI()
        app.include_router(router)
        app.dependency_overrides[get_db] = sessions
        self.client = TestClient(app)
        self.addCleanup(self.client.close)

    def record(self, visitor_id, view_id):
        return self.client.post(
            "/api/site-traffic",
            json={"visitor_id": visitor_id, "view_id": view_id},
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
