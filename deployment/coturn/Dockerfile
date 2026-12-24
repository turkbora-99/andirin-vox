FROM coturn/coturn:4.6.2
COPY turnserver.conf.template /etc/coturn/turnserver.conf.template
COPY entrypoint.sh /usr/local/bin/coturn-entrypoint.sh
USER root
RUN chmod 0755 /usr/local/bin/coturn-entrypoint.sh
USER turnserver
ENTRYPOINT ["/usr/local/bin/coturn-entrypoint.sh"]
