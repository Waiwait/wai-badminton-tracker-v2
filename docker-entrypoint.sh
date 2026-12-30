#!/bin/sh
set -e

cd /app/backend

echo "Running migrations..."
python manage.py migrate --noinput

echo "Collecting static files..."
python manage.py collectstatic --noinput

if [ -n "$DJANGO_SUPERUSER_USERNAME" ] && [ -n "$DJANGO_SUPERUSER_EMAIL" ] && [ -n "$DJANGO_SUPERUSER_PASSWORD" ]; then
    echo "Ensuring superuser exists..."
    python manage.py shell << 'EOF'
import os
from django.contrib.auth import get_user_model

User = get_user_model()
username = os.environ["DJANGO_SUPERUSER_USERNAME"]
email = os.environ["DJANGO_SUPERUSER_EMAIL"]
password = os.environ["DJANGO_SUPERUSER_PASSWORD"]

if not User.objects.filter(username=username).exists():
    User.objects.create_superuser(username=username, email=email, password=password)
    print(f"Superuser '{username}' created.")
else:
    print(f"Superuser '{username}' already exists.")
EOF
fi

DEBUG_LOWER=$(echo "${DJANGO_DEBUG:-False}" | tr '[:upper:]' '[:lower:]')
PORT="${PORT:-8000}"

if [ "$DEBUG_LOWER" = "true" ]; then
    echo "Starting Django development server on 0.0.0.0:${PORT}..."
    exec python manage.py runserver "0.0.0.0:${PORT}"
else
    echo "Starting Gunicorn on 0.0.0.0:${PORT}..."
    exec gunicorn config.wsgi:application \
        --bind "0.0.0.0:${PORT}" \
        --workers "${GUNICORN_WORKERS:-2}" \
        --threads "${GUNICORN_THREADS:-2}" \
        --log-level info
fi
