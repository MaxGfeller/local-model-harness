FROM --platform=linux/amd64 python:3.13-slim-bookworm@sha256:e7eb637a371cde6969075753238611dfda78dc9eeea4b5790708ebf4f1addee7
RUN pip install --no-cache-dir pytest==8.4.2 hypothesis==6.140.3 six==1.17.0 tzdata==2025.2 typing-extensions==4.15.0 markdown-it-py==4.0.0 pygments==2.19.2 freezegun==1.5.5
RUN pip install --no-cache-dir pytest-cov==7.0.0 click==8.3.0
ENV PYTHONPATH=/app/src:/app PYTHONDONTWRITEBYTECODE=1
WORKDIR /app
