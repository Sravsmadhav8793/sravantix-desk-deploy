FROM python:3.12-slim
WORKDIR /app
COPY core.js invoice.js ./
COPY lib ./lib
COPY icons ./icons
COPY mobile ./mobile
COPY cloud ./cloud
ENV AD_DATA=/data AD_TRUST_PROXY=1
VOLUME /data
EXPOSE 10000
CMD ["python", "cloud/server.py"]
