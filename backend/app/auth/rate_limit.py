import math
import threading
import time
from collections import defaultdict, deque
from collections.abc import Callable


class LoginRateLimiter:
    """In-memory sliding-window rate limiter keyed by (ip, username)."""

    def __init__(
        self,
        max_attempts: int = 5,
        window_seconds: int = 600,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.max_attempts = max_attempts
        self.window_seconds = window_seconds
        self._clock = clock
        self._lock = threading.Lock()
        self._attempts: dict[tuple[str, str], deque[float]] = defaultdict(deque)

    def _make_key(self, ip: str, username: str) -> tuple[str, str]:
        return (ip.strip() or "unknown", username.strip().lower())

    def _prune(self, bucket: deque[float], now: float) -> None:
        cutoff = now - self.window_seconds
        while bucket and bucket[0] <= cutoff:
            bucket.popleft()

    def check(self, ip: str, username: str) -> int | None:
        """Return Retry-After seconds if rate-limited, otherwise None."""
        key = self._make_key(ip, username)
        now = self._clock()
        with self._lock:
            bucket = self._attempts.get(key)
            if not bucket:
                return None
            self._prune(bucket, now)
            if not bucket:
                del self._attempts[key]
                return None
            if len(bucket) >= self.max_attempts:
                retry_after = max(1, math.ceil(bucket[0] + self.window_seconds - now))
                return retry_after
            return None

    def record_failure(self, ip: str, username: str) -> None:
        """Record a failed login attempt for (ip, username)."""
        key = self._make_key(ip, username)
        now = self._clock()
        with self._lock:
            bucket = self._attempts[key]
            self._prune(bucket, now)
            bucket.append(now)

    def reset(self, ip: str, username: str) -> None:
        """Clear failed attempts for (ip, username) after a successful login."""
        key = self._make_key(ip, username)
        with self._lock:
            self._attempts.pop(key, None)

    def clear_all(self) -> None:
        """Clear all tracked login attempts."""
        with self._lock:
            self._attempts.clear()


_rate_limiter = LoginRateLimiter()


def get_login_rate_limiter() -> LoginRateLimiter:
    """Return the shared login rate limiter instance."""
    return _rate_limiter
