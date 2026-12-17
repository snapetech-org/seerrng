# Lumen: build the static app, then serve it with nginx in front of SeerrNG.
FROM mirror.gcr.io/library/node:24.24.0-alpine3.25@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4 AS build
WORKDIR /app/lumen
RUN apk upgrade --no-cache zlib
COPY lumen/package.json lumen/package-lock.json ./
RUN npm ci
# Shared React components under /app/src use the same installation as Lumen.
RUN ln -s /app/lumen/node_modules /app/node_modules
COPY lumen/ .
COPY config/i18n/locales.json /app/config/i18n/locales.json
COPY src/i18n/locale/ /app/src/i18n/locale/
COPY src/assets/tmdb_logo.svg /app/src/assets/tmdb_logo.svg
COPY src/utils/messageDescriptors.ts src/utils/planningMessages.ts /app/src/utils/
COPY src/utils/advancedThemePresets.ts \
     src/utils/creditPriority.ts \
     src/utils/imdbWatchlistCsv.ts \
     src/utils/numberHelpers.ts \
     src/utils/safeUrl.ts \
     /app/src/utils/
COPY server/constants/issue.ts /app/server/constants/issue.ts
COPY server/constants/mediaCategories.ts /app/server/constants/mediaCategories.ts
COPY server/lib/permissions.ts /app/server/lib/permissions.ts
COPY src/components/GameLibrary/Evening.tsx src/components/GameLibrary/eveningRules.ts src/components/GameLibrary/pass-pad.js src/components/GameLibrary/pass-pad.d.ts src/components/GameLibrary/PickSwap.tsx src/components/GameLibrary/pick-swap.ts /app/src/components/GameLibrary/
COPY src/components/TvDetails/Together.tsx src/components/TvDetails/SharedCheckpoint.tsx /app/src/components/TvDetails/
COPY src/components/Setup/setupDefaultsLogic.ts /app/src/components/Setup/setupDefaultsLogic.ts
COPY server/utils/advancedThemeOverrides.ts /app/server/utils/advancedThemeOverrides.ts
RUN npm run build

# Keep the upstream entrypoint and template behavior. Install nginx and
# its matching njs module together on Alpine 3.25, which ships patched
# BusyBox packages on both amd64 and arm64.
FROM nginx:1.30.9-alpine@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce AS nginx-config
FROM alpine:3.25@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e
RUN addgroup -S -g 101 nginx && adduser -S -D -H -u 101 -G nginx nginx && \
    apk upgrade --no-cache && \
    apk add --no-cache nginx nginx-mod-http-js gettext-envsubst && \
    ln -sf /dev/stdout /var/log/nginx/access.log && \
    ln -sf /dev/stderr /var/log/nginx/error.log
COPY --from=nginx-config /etc/nginx/nginx.conf /etc/nginx/nginx.conf
COPY --from=nginx-config /docker-entrypoint.sh /docker-entrypoint.sh
COPY --from=nginx-config /docker-entrypoint.d/20-envsubst-on-templates.sh /docker-entrypoint.d/
# SEERR_URL (or SEERR_INTERNAL_URL) = how this container reaches SeerrNG, e.g. http://seerrng:5055
ENV SEERR_URL=http://seerrng:5055
# SEERR_FULL_URL (or SEERR_BROWSER_URL) = the address people open full SeerrNG at, for
# pages Lumen doesn't have (issues, settings, users...)
ENV SEERR_FULL_URL=http://seerrng:5055
# reverse proxy/tunnel in front of Lumen whose forwarding headers are believed (none by default)
ENV LUMEN_TRUSTED_PROXIES=
ENV LUMEN_REAL_IP_HEADER=X-Forwarded-For
COPY lumen/deploy/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY lumen/deploy/05-lumen-env-aliases.envsh /docker-entrypoint.d/05-lumen-env-aliases.envsh
COPY lumen/deploy/15-lumen-trusted-proxies.sh /docker-entrypoint.d/15-lumen-trusted-proxies.sh
RUN chmod 755 /docker-entrypoint.d/05-lumen-env-aliases.envsh /docker-entrypoint.d/15-lumen-trusted-proxies.sh
COPY --from=build /app/lumen/dist /usr/share/nginx/html
# "Lumen settings for everyone" are saved by a small nginx script (njs, shipped with this
# image) into /lumen-data: a folder the installer mounts, writable by user 101 (nginx). It is
# deliberately not created here, so settings are never saved inside a container that an
# update would replace. Without it the admin page offers lumen-config.json as a download.
COPY lumen/deploy/lumen-config.js /etc/nginx/lumen/lumen-config.js
RUN sed -i '1i load_module /usr/lib/nginx/modules/ngx_http_js_module.so;' /etc/nginx/nginx.conf
# The entrypoint renders only proxy configuration. Everything nginx writes (that
# configuration, its temporary files and PID) goes under /tmp, so the image runs as any
# unprivileged user: nginx (101) by default, or e.g. `user: "1000:1000"` in compose to match
# the owner of the mounted /lumen-data folder. The static app stays read-only.
ENV NGINX_ENVSUBST_OUTPUT_DIR=/tmp/lumen/conf.d
RUN sed -i \
      -e 's@/run/nginx.pid@/tmp/nginx.pid@' \
      -e 's@include /etc/nginx/conf.d/\*.conf;@include /tmp/lumen/conf.d/*.conf;@' \
      -e 's@^http {@http {\n    client_body_temp_path /tmp/lumen/client_temp;\n    proxy_temp_path /tmp/lumen/proxy_temp;\n    fastcgi_temp_path /tmp/lumen/fastcgi_temp;\n    uwsgi_temp_path /tmp/lumen/uwsgi_temp;\n    scgi_temp_path /tmp/lumen/scgi_temp;@' \
      /etc/nginx/nginx.conf && \
    grep -q 'include /tmp/lumen/conf.d/\*.conf;' /etc/nginx/nginx.conf && \
    grep -q 'client_body_temp_path /tmp/lumen/client_temp;' /etc/nginx/nginx.conf && \
    rm -f /etc/nginx/conf.d/default.conf
USER nginx
EXPOSE 80
ENTRYPOINT ["/docker-entrypoint.sh"]
CMD ["nginx", "-g", "daemon off;"]
STOPSIGNAL SIGQUIT
