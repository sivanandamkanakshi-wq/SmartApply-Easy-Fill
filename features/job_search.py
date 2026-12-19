"""
Smart Job Search blueprint for SmartApply, backed by the Adzuna API
(https://developer.adzuna.com).

Environment variables: ADZUNA_APP_ID, ADZUNA_APP_KEY, ADZUNA_COUNTRY (default "in").
"""

import logging
import os
import time

import requests
from flask import Blueprint, render_template, request

from core import login_required

logger = logging.getLogger("smartapply.jobsearch")

job_search_bp = Blueprint("job_search", __name__)

ADZUNA_APP_ID = os.getenv("ADZUNA_APP_ID", "").strip()
ADZUNA_APP_KEY = os.getenv("ADZUNA_APP_KEY", "").strip()
ADZUNA_COUNTRY = (os.getenv("ADZUNA_COUNTRY", "in").strip() or "in").lower()

# Tiny in-process cache: repeating a search is instant and saves Adzuna quota.
CACHE_TTL_SECONDS = 120
CACHE_MAX_ENTRIES = 100
_cache = {}


def _cache_get(key):
    entry = _cache.get(key)
    if entry and time.time() - entry[0] < CACHE_TTL_SECONDS:
        return entry[1]
    _cache.pop(key, None)
    return None


def _cache_set(key, value):
    if len(_cache) >= CACHE_MAX_ENTRIES:
        _cache.pop(min(_cache, key=lambda k: _cache[k][0]), None)
    _cache[key] = (time.time(), value)


def _parse_jobs(data):
    jobs = []
    for item in data.get("results", []):
        full_description = (item.get("description") or "").strip()
        jobs.append({
            "title": item.get("title", "Untitled role"),
            "company": (item.get("company") or {}).get("display_name", "Unknown company"),
            "location": (item.get("location") or {}).get("display_name", ""),
            "salary_min": item.get("salary_min"),
            "salary_max": item.get("salary_max"),
            "description": full_description[:220],
            "full_description": full_description[:3000],  # used to prefill AI Auto Apply
            "apply_url": item.get("redirect_url", "#"),
            "created": (item.get("created") or "")[:10],
        })
    return jobs


@job_search_bp.route("/jobs")
@login_required
def job_search():
    query = request.args.get("what", "").strip()[:100]
    location = request.args.get("where", "").strip()[:100]
    jobs = []
    error = None
    searched = bool(query or location)

    if searched:
        if not ADZUNA_APP_ID or not ADZUNA_APP_KEY:
            error = "Smart Job Search isn't fully set up yet \u2014 add ADZUNA_APP_ID and ADZUNA_APP_KEY to your environment."
        else:
            cache_key = (ADZUNA_COUNTRY, query.lower(), location.lower())
            cached = _cache_get(cache_key)
            if cached is not None:
                jobs = cached
            else:
                params = {
                    "app_id": ADZUNA_APP_ID,
                    "app_key": ADZUNA_APP_KEY,
                    "results_per_page": 20,
                    "content-type": "application/json",
                    "max_days_old": 30,
                    "sort_by": "date",
                }
                if query:
                    params["what"] = query
                if location:
                    params["where"] = location

                url = f"https://api.adzuna.com/v1/api/jobs/{ADZUNA_COUNTRY}/search/1"
                try:
                    response = requests.get(url, params=params, timeout=15)
                    response.raise_for_status()
                    jobs = _parse_jobs(response.json())
                    _cache_set(cache_key, jobs)
                except (requests.exceptions.RequestException, ValueError) as exc:
                    # Never log str(exc): it contains the full URL including app_key.
                    status = getattr(getattr(exc, "response", None), "status_code", "n/a")
                    logger.error("Adzuna request failed: %s (HTTP %s)", type(exc).__name__, status)
                    error = "Something went wrong fetching job listings. Please try again in a moment."

    return render_template(
        "job_search.html",
        jobs=jobs,
        query=query,
        location=location,
        searched=searched,
        error=error,
    )
