# signing-guard has ZERO runtime npm dependencies, so there is nothing to install:
# the image is just the Node runtime + src/.
#
# distroless = no shell, no package manager, no npm/yarn/corepack, no busybox.
# That removes where node:*-alpine's CVEs come from (npm's bundled packages,
# busybox, apk-tools), and leaves an attacker with nothing to run if they get in.
#
# Production: pin by digest, and rebuild regularly to pick up Debian security fixes
#   docker buildx imagetools inspect gcr.io/distroless/nodejs24-debian13:nonroot
#   FROM gcr.io/distroless/nodejs24-debian13:nonroot@sha256:<digest>
FROM gcr.io/distroless/nodejs24-debian13:nonroot

WORKDIR /app
COPY src ./src

ENV NODE_ENV=production \
    NODE_OPTIONS="--disable-warning=ExperimentalWarning"

# compose also sets user 10001 (owns tls/guard on the host)
USER 10001:10001
EXPOSE 8443

# distroless entrypoint is already /nodejs/bin/node; Node 24 runs .ts directly (type stripping)
CMD ["src/server.ts"]
