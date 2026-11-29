# Local daemon

The daemon is an outbound-authenticated broker for paired, allowlisted folders and local Docker sandboxes. It is not a remote shell. It must enforce folder allowlists, capability scopes, deadlines, and visible offline/no-reroute behavior.

## Container

Build and run the daemon image from this directory:

```sh
docker build -t agent-runtime-daemon -f Dockerfile .
docker run --rm -p 7070:7070 agent-runtime-daemon
```

The image runs as a non-root user and intentionally does not mount or access the host Docker socket. The current implementation exposes only the health endpoint; pairing, folder allowlists, and sandbox brokering are to be added behind this boundary.
