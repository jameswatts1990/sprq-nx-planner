"""Over-long input is the client's mistake, never a 500: the `actor` name (body and query) is
checked against its 120-character columns up front, and any other value Postgres won't store
(DataError) comes back as a 422 without the SQL or its parameters. SQLite, which these tests run
on, doesn't enforce column lengths, so the DataError case is raised by hand."""

import logging

from sqlalchemy.exc import DataError

from app.api import qc as qc_api
from app.models.audit import AuditLog

KEY = "TRACTION-RUN-2589|1|A1"
IGNORE = "/api/qc/review/ignore"


def test_a_body_actor_over_120_characters_is_refused(client):
    resp = client.post(IGNORE, json={"key": KEY, "reason": "x", "actor": "a" * 121})
    assert resp.status_code == 422
    assert resp.json()["detail"][0]["loc"] == ["body", "actor"]


def test_a_body_actor_of_120_characters_is_stored_trimmed(client):
    resp = client.post(IGNORE, json={"key": KEY, "reason": "x", "actor": f"  {'a' * 120}  "})
    assert resp.status_code == 201
    assert resp.json()["ignored_by"] == "a" * 120


def test_a_blank_body_actor_falls_back_to_the_operator_header(client):
    resp = client.post(IGNORE, json={"key": KEY, "reason": "x", "actor": "   "}, headers={"X-RunNx-Actor": "ab12"})
    assert resp.status_code == 201
    assert resp.json()["ignored_by"] == "ab12"


def test_a_query_actor_over_120_characters_is_refused(client):
    resp = client.post(f"{IGNORE}?actor={'a' * 121}", json={"key": KEY, "reason": "x"})
    assert resp.status_code == 422
    assert resp.json()["detail"][0]["loc"] == ["query", "actor"]


def test_a_query_actor_is_trimmed(client, db_session):
    assert client.post(f"{IGNORE}?actor=%20ab12%20", json={"key": KEY, "reason": "x"}).status_code == 201
    assert db_session.query(AuditLog.actor).filter(AuditLog.action == "ignore_qc_review_well").scalar() == "ab12"


def test_a_value_the_database_wont_store_is_a_422_without_the_sql(client, monkeypatch, caplog):
    def too_long(*_args, **_kwargs):
        raise DataError(
            "INSERT INTO qc_review_ignores (reason) VALUES (%(reason)s)",
            {"reason": "secret-user-text"},
            Exception("value too long for type character varying(500)"),
        )

    monkeypatch.setattr(qc_api.qc_review, "ignore_well", too_long)
    with caplog.at_level(logging.WARNING):
        resp = client.post(IGNORE, json={"key": KEY, "reason": "x"})

    assert resp.status_code == 422
    assert resp.json() == {"detail": "A value is too long or not valid for its field."}
    for text in (resp.text, caplog.text):
        assert "secret-user-text" not in text and "INSERT" not in text
    assert "/api/qc/review/ignore" in caplog.text
