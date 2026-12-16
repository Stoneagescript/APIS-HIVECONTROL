import contextlib, msvcrt
from pathlib import Path
@contextlib.contextmanager
def locked(folder):
    with (Path(folder) / 'batch-run.lock').open('a+b') as lock:
        lock.seek(0, 2)
        if not lock.tell():
            lock.write(b'0')
            lock.flush()
        lock.seek(0)
        try:
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError as err:
            raise ValueError('batch_stage_busy') from err
        yield
