#!/bin/bash
# Saves today's live waits and schedules for the four parks into tests/fixtures/
# (git-ignored: ThemeParks.wiki data is for showing in the app, not republishing).
set -e
cd "$(dirname "$0")"; mkdir -p fixtures
for id in 75ea578a-adc8-4116-a54d-dccb60765ef9 47f90d2c-e191-4239-a466-5892ef59a88b 288747d1-8b4f-4a64-867e-ea7c9b27bad8 1c84a229-8862-4648-9c71-378ddd2c7693; do
  curl -fsS -m 30 -o "fixtures/live_$id.json" "https://api.themeparks.wiki/v1/entity/$id/live"
  curl -fsS -m 30 -o "fixtures/sched_$id.json" "https://api.themeparks.wiki/v1/entity/$id/schedule"
  sleep 1
done
echo "saved $(ls fixtures | wc -l) files"
