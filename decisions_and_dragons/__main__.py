"""Allow running via `python -m decisions_and_dragons`."""

import sys
from .cli import main

if __name__ == "__main__":
    sys.exit(main())
