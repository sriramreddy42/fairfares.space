#!/usr/bin/env python3
"""Remove non-rental user content while preserving accounts and car rentals.

This maintenance command is deliberately explicit: it clears housing, rides,
Ask/community, people-discovery, Chitthi, staff workspace, testimonials, and
app-feedback records. It does *not* delete users, authentication, cars,
bookings, payments, insurance, or other rental operations data.

Run with --dry-run first. --apply creates a SQLite backup before any write.
If a verified, immediately preceding backup already exists, --reuse-backup can
be used to avoid consuming disk space creating a duplicate copy. This is
particularly useful on constrained persistent disks.
"""

from __future__ import annotations

import argparse
import shutil
import sqlite3
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DB = ROOT / "data" / "fairfares.sqlite3"

# Child tables must precede their parents. Tables absent from an older database
# are harmlessly skipped so this command remains safe across migrations.
TABLES = (
    # Chitthi and communities are deleted first because a conversation may
    # reference a housing post (for example, a host/guest thread). Removing
    # the conversation graph before its linked post keeps foreign-key checks
    # enabled throughout the purge.
    "chat_message_reports",
    "chat_message_reactions",
    "chat_message_mentions",
    "chat_attachment_device_receipts",
    "chat_attachment_download_receipts",
    "chat_message_envelopes",
    "chat_attachment_uploads",
    "chat_message_receipts",
    "chat_messages",
    "chat_conversation_consolidations",
    "chat_participants",
    "chat_group_invites",
    "chat_community_members",
    "chat_conversations",
    "chat_communities",
    "chat_key_backups",
    "chat_device_keys",
    "chat_user_blocks",
    # Housing
    "housing_match_pushes",
    "accommodation_interests",
    "accommodation_post_images",
    "accommodation_deletion_audit",
    "accommodation_posts",
    # Carpool / rides
    "ride_ratings",
    "ride_dispatch_notifications",
    "ride_instances",
    "ride_posts",
    "ride_driver_profiles",
    # Ask and legacy community/feed content
    "ask_community_reports",
    "ask_community_reactions",
    "ask_community_saved_posts",
    "ask_community_answers",
    "ask_community_post_images",
    "ask_community_posts",
    "ask_community_guest_sessions",
    "community_reports",
    "community_reactions",
    "community_saved_posts",
    "community_answers",
    "community_post_images",
    "community_posts",
    "user_feed_post_images",
    "user_feed_posts",
    "community_video_uploads",
    # People map / relationships
    "member_suggestion_feedback",
    "member_connections",
    "member_contact_pools",
    "user_location_stays",
    # Internal and public non-rental feedback/content.
    "workspace_post_comments",
    "workspace_post_reactions",
    "workspace_group_members",
    "workspace_posts",
    "workspace_groups",
    "testimonials",
    "app_feedback",
)


def existing_tables(con: sqlite3.Connection) -> set[str]:
    return {
        str(row[0])
        for row in con.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
        )
    }


def counts(con: sqlite3.Connection, tables: set[str]) -> dict[str, int]:
    return {
        table: int(con.execute(f'SELECT COUNT(*) FROM "{table}"').fetchone()[0])
        for table in TABLES
        if table in tables
    }


def reset_people_discovery(con: sqlite3.Connection, tables: set[str]) -> int:
    if "users" not in tables:
        return 0
    available = {row[1] for row in con.execute('PRAGMA table_info("users")')}
    reset_values = {
        "local_city": "''",
        "relocation_city": "''",
        "relocation_month": "''",
        "relocation_company": "''",
        "relocation_reason": "''",
        "relocation_discoverable": "0",
        "local_connection_discoverable": "0",
        "people_discoverable": "0",
        "people_discovery_configured": "0",
        "people_match_mutuals": "0",
        "people_match_groups": "0",
        "share_mutual_connection_count": "0",
    }
    assignments = [f'"{key}" = {value}' for key, value in reset_values.items() if key in available]
    if not assignments:
        return 0
    cursor = con.execute(f'UPDATE users SET {", ".join(assignments)}')
    return max(0, int(cursor.rowcount or 0))


def backup_database(db_path: Path) -> Path:
    backup_dir = db_path.parent / "backups"
    backup_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    destination = backup_dir / f"fairfares-{stamp}-before-non-rental-purge.sqlite3"
    with sqlite3.connect(db_path) as source, sqlite3.connect(destination) as target:
        source.backup(target)
    return destination


def verify_existing_backup(backup_path: Path) -> Path:
    """Confirm an operator-supplied backup exists and is a valid SQLite DB."""
    backup = backup_path.expanduser().resolve()
    if not backup.is_file():
        raise ValueError(f"backup not found: {backup}")
    with sqlite3.connect(backup) as con:
        result = con.execute("PRAGMA integrity_check").fetchone()
    if not result or result[0] != "ok":
        raise ValueError(f"backup integrity check failed: {backup}")
    return backup


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, default=DEFAULT_DB)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--apply", action="store_true")
    parser.add_argument(
        "--reuse-backup",
        type=Path,
        help="A verified backup of this database created immediately before this run.",
    )
    args = parser.parse_args()
    if args.dry_run == args.apply:
        parser.error("choose exactly one of --dry-run or --apply")
    if args.reuse_backup and not args.apply:
        parser.error("--reuse-backup requires --apply")
    db_path = args.db.expanduser().resolve()
    if not db_path.is_file():
        parser.error(f"database not found: {db_path}")

    with sqlite3.connect(db_path) as con:
        con.execute("PRAGMA foreign_keys = ON")
        tables = existing_tables(con)
        before = counts(con, tables)
        reset_count = int(con.execute("SELECT COUNT(*) FROM users").fetchone()[0]) if "users" in tables else 0
        summary = {name: total for name, total in before.items() if total}
        print({"would_delete": summary, "would_reset_people_discovery_for_users": reset_count})
        if args.dry_run:
            return

    try:
        backup = verify_existing_backup(args.reuse_backup) if args.reuse_backup else backup_database(db_path)
    except ValueError as error:
        parser.error(str(error))
    with sqlite3.connect(db_path) as con:
        con.execute("PRAGMA foreign_keys = ON")
        con.execute("PRAGMA defer_foreign_keys = ON")
        tables = existing_tables(con)
        deleted: dict[str, int] = {}
        for table in TABLES:
            if table not in tables:
                continue
            cursor = con.execute(f'DELETE FROM "{table}"')
            if cursor.rowcount:
                deleted[table] = int(cursor.rowcount)
        users_reset = reset_people_discovery(con, tables)
        con.commit()
    print({"backup": str(backup), "deleted": deleted, "people_discovery_reset_for_users": users_reset})


if __name__ == "__main__":
    main()
