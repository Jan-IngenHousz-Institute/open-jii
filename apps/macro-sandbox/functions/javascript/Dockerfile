# JavaScript macro sandbox Lambda

FROM public.ecr.aws/lambda/nodejs:26

# The base image lags AL2023 security fixes, and its repos are locked to its own
# release, so only --releasever=latest reaches them.
RUN dnf upgrade -y --releasever=latest \
 && dnf clean all

# Remove npm/corepack so sandbox code cannot install packages, and the AWS SDK the
# runtime bundles for handlers to require. The runtime itself imports nothing from it,
# this handler never loads it and macro code has no require, so all it adds is the
# CVEs of its own dependencies (axios, undici, follow-redirects, brace-expansion).
RUN rm -rf /var/lang/lib/node_modules/npm /var/lang/lib/node_modules/corepack \
           /var/lang/bin/npm /var/lang/bin/npx /var/lang/bin/corepack \
           /var/runtime/node_modules

# Wrapper and helpers
COPY lib/wrappers/wrapper.js ${LAMBDA_TASK_ROOT}/wrappers/wrapper.js
COPY lib/helpers/helpers.js ${LAMBDA_TASK_ROOT}/src/helpers/helpers.js

# Lambda handler
COPY functions/javascript/handler.js ${LAMBDA_TASK_ROOT}/handler.js

CMD ["handler.handler"]
