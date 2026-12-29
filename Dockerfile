FROM node:24-alpine AS check
WORKDIR /src
COPY manifest.json *.js *.css *.html *.png *.svg check.cjs ./
RUN node check.cjs

FROM alpine:3.22 AS package
RUN apk add --no-cache zip
WORKDIR /extension
COPY --from=check /src/ ./
RUN zip -q /MemBrush.zip *.js *.html *.css *.png *.svg manifest.json

FROM scratch AS export
COPY --from=package /MemBrush.zip /
