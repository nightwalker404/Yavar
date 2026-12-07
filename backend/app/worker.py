import argparse
import asyncio
import logging
import signal
import sys
from collections.abc import Sequence

from app.config import get_settings
from app.db import get_session_factory
from app.observability import configure_json_logging
from app.services.jobs import (
    ensure_nightly_insights_jobs,
    ensure_nightly_rate_sync_jobs,
    reclaim_stale_running_jobs,
    run_worker_once,
)

_LOGGER = logging.getLogger("yavar.worker")


async def run_worker_forever(
    stop_event: asyncio.Event,
    *,
    poll_seconds: float | None = None,
) -> None:
    """Poll the jobs table with FOR UPDATE SKIP LOCKED until stop_event is set."""
    settings = get_settings()
    interval = settings.worker_poll_seconds if poll_seconds is None else poll_seconds
    db_factory = get_session_factory()

    async with db_factory() as db:
        reclaimed = await reclaim_stale_running_jobs(
            db,
            stale_after_seconds=settings.job_timeout_seconds + 30.0,
        )
        await db.commit()
        if reclaimed > 0:
            _LOGGER.warning("reclaimed_stale_running_jobs", extra={"attempts": reclaimed})

    _LOGGER.info("worker_started")
    while not stop_event.is_set():
        try:
            async with db_factory() as db:
                scheduled = await ensure_nightly_insights_jobs(db)
                scheduled_rates = await ensure_nightly_rate_sync_jobs(db)
                await db.commit()
                if scheduled or scheduled_rates:
                    _LOGGER.info(
                        "nightly_jobs_scheduled",
                        extra={"attempts": len(scheduled) + len(scheduled_rates)},
                    )

            outcome = await run_worker_once(db_factory)
            if outcome is not None:
                continue
        except Exception:
            _LOGGER.exception("worker_loop_iteration_failed")

        try:
            await asyncio.wait_for(stop_event.wait(), timeout=interval)
        except TimeoutError:
            pass

    _LOGGER.info("worker_stopped")


async def _run_cli(once: bool) -> int:
    settings = get_settings()
    configure_json_logging(settings.log_level)
    db_factory = get_session_factory()

    if once:
        async with db_factory() as db:
            await ensure_nightly_insights_jobs(db)
            await ensure_nightly_rate_sync_jobs(db)
            await db.commit()
        processed = 0
        while await run_worker_once(db_factory) is not None:
            processed += 1
        _LOGGER.info("worker_once_completed", extra={"attempts": processed})
        return 0

    stop_event = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, stop_event.set)
        except NotImplementedError:
            pass

    await run_worker_forever(stop_event)
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    """Entrypoint for the standalone Yavar background worker."""
    parser = argparse.ArgumentParser(description="Run Yavar background jobs worker.")
    parser.add_argument(
        "--once",
        action="store_true",
        help="Drain all currently due pending jobs and exit.",
    )
    args = parser.parse_args(list(argv) if argv is not None else None)
    return asyncio.run(_run_cli(once=args.once))


if __name__ == "__main__":
    sys.exit(main())
