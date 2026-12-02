Test-only TLS material for `worker/sslInspector.test.ts`: a self-signed P-256
certificate for `tls.test`, valid for 10 years. It is not trusted anywhere and
protects nothing. Regenerate with:

    openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
      -keyout tls-key.pem -out tls-cert.pem -days 3650 \
      -subj "/O=PulseOps Test CA/CN=tls.test"
