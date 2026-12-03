"""Build marker written by the deploy automation.

The committed value is empty so local development and Docker builds do not
pretend to be a specific commit. The deploy script and GitHub Actions overwrite
this file with the commit SHA before uploading so `/api/health` can prove which
build is actually live.
"""

BUILD_SHA = ""
