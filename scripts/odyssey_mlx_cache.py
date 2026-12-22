"""Scoped prefix reuse for a serialized mlx_vlm hybrid checkpoint worker.

Use one instance per authenticated worker and loaded model. Pass the HAL
loopback header (or None) and the same prefill step used by generate().
The helper has no disk tier and never mutates MLX global state.
"""
import re
import time


def _aligned_manager(step):
    from mlx_vlm import apc

    class AlignedCheckpoints(apc.APCManager):
        def checkpoint_prefix_length(self, token_ids, *, extra_hash=0):
            # A divergence inside a chunk would split a later cold prefill.
            # Only periodic boundaries are candidates for reuse.
            return 0

        def store_exact_cache(self, token_ids, prompt_cache, *, extra_hash=0):
            # MLX also offers a final snapshot one token before the end.
            # Restoring a partial chunk shifts every subsequent chunk.
            if not token_ids or len(token_ids) % step:
                return False
            return super().store_exact_cache(token_ids, prompt_cache, extra_hash=extra_hash)

    return AlignedCheckpoints(block_size=16, disk=None, overrides={
        "checkpoint_interval_tokens": step, "checkpoint_entries": 4,
        "checkpoint_guard_tokens": 1,
    })


class ScopedPrefixes:
    def __init__(self):
        self._scope = None
        self._manager = None
        self._expires = 0

    def options(self, scope, *, prefill_step_size=256):
        step = prefill_step_size
        if (not isinstance(scope, str) or not re.fullmatch("[0-9a-f]{64}", scope)
                or type(step) is not int or step <= 0 or step % 16):
            self.__init__()
            return {}
        now = time.monotonic()
        if self._scope != (scope, step) or now >= self._expires:
            self._manager = _aligned_manager(step)
            self._scope = (scope, step)
            self._expires = now + 300
        return {"apc_manager": self._manager}
