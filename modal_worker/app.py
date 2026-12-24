"""SplatSafe Modal GPU smoke worker.

Exposes two lightweight HTTP endpoints:
- GET  health:   free CPU liveness probe
- POST dispatch: authenticates trigger token, spawns an async GPU/CPU task,
                 and returns 202 Accepted immediately with the Modal call ID.

The spawned task probes compute details (NVIDIA GPU/CUDA when SPLATSAFE_MODAL_GPU
is set, or CPU/RAM fallback on free tier) and posts signed progress + completion
callbacks back to the Cloudflare Worker D1 API.
"""

import hashlib
import hmac
import json
import os
import platform
import re
import socket
import subprocess
import time
from datetime import datetime, timezone
from urllib.parse import urlparse

import modal

APP_NAME = "splatsafe-gpu-smoke"
GPU_TYPE = os.environ.get("SPLATSAFE_MODAL_GPU") or None
SCALEDOWN_WINDOW = int(os.environ.get("SPLATSAFE_MODAL_SCALEDOWN", "15"))
MAX_CONTAINERS = int(os.environ.get("SPLATSAFE_MODAL_MAX_CONTAINERS", "2"))
SECRET_NAME = "splatsafe-webhook"

image = modal.Image.debian_slim(python_version="3.11").pip_install(
    "fastapi[standard]>=0.115,<1",
    "requests>=2.32,<3",
)

app = modal.App(APP_NAME)
webhook_secret = modal.Secret.from_name(SECRET_NAME)


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _sign_body(raw_body: bytes, secret: str) -> str:
    digest = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    return f"sha256={digest}"


def _is_allowed_callback(url: str) -> bool:
    parsed = urlparse(url)
    if parsed.scheme == "https" and parsed.hostname:
        return True
    if parsed.scheme == "http" and parsed.hostname in {"127.0.0.1", "localhost"}:
        return True
    return False


def _post_callback(callback_url: str, payload: dict) -> None:
    import requests

    secret = os.environ["CALLBACK_SECRET"]
    raw_body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode(
        "utf-8"
    )
    headers = {
        "Content-Type": "application/json",
        "X-SplatSafe-Signature": _sign_body(raw_body, secret),
    }
    resp = requests.post(callback_url, data=raw_body, headers=headers, timeout=20)
    resp.raise_for_status()


def _probe_nvidia_gpu() -> dict:
    full_out = subprocess.check_output(["nvidia-smi"], text=True, timeout=15)
    cuda_match = re.search(r"CUDA Version:\s*([0-9.]+)", full_out)
    cuda_version = cuda_match.group(1) if cuda_match else "unknown"

    csv_out = subprocess.check_output(
        [
            "nvidia-smi",
            "--query-gpu=name,driver_version,memory.total,memory.free,memory.used",
            "--format=csv,noheader,nounits",
        ],
        text=True,
        timeout=15,
    ).strip()

    gpus = []
    for line in csv_out.splitlines():
        parts = [p.strip() for p in line.split(",")]
        if len(parts) >= 5:
            gpus.append(
                {
                    "name": parts[0],
                    "driver_version": parts[1],
                    "memory_total_mib": int(parts[2]),
                    "memory_free_mib": int(parts[3]),
                    "memory_used_mib": int(parts[4]),
                }
            )

    return {
        "cuda_version": cuda_version,
        "gpu_count": len(gpus),
        "gpus": gpus,
        "primary_gpu": gpus[0] if gpus else None,
    }


def _probe_cpu_fallback() -> dict:
    mem_total_mib = None
    mem_free_mib = None
    try:
        with open("/proc/meminfo", "r", encoding="utf-8") as f:
            info = {}
            for line in f:
                if ":" in line:
                    k, v = line.split(":", 1)
                    num = re.search(r"(\d+)", v)
                    if num:
                        info[k.strip()] = int(num.group(1))
            if "MemTotal" in info:
                mem_total_mib = round(info["MemTotal"] / 1024)
            if "MemAvailable" in info:
                mem_free_mib = round(info["MemAvailable"] / 1024)
    except OSError:
        pass

    return {
        "mode": "cpu_smoke",
        "cuda_version": "N/A (CPU)",
        "driver_version": f"cpu-x{os.cpu_count() or 1}",
        "gpu_count": 0,
        "gpus": [],
        "primary_gpu": {
            "name": "CPU 冒烟模式（设置 SPLATSAFE_MODAL_GPU=T4 启用 GPU）",
            "driver_version": platform.machine(),
            "memory_total_mib": mem_total_mib,
            "memory_free_mib": mem_free_mib,
            "memory_used_mib": (
                mem_total_mib - mem_free_mib
                if mem_total_mib is not None and mem_free_mib is not None
                else None
            ),
        },
        "cpu_count": os.cpu_count(),
    }


@app.function(
    image=image,
    gpu=GPU_TYPE,
    cpu=1.0,
    memory=1024,
    timeout=120,
    min_containers=0,
    max_containers=MAX_CONTAINERS,
    scaledown_window=SCALEDOWN_WINDOW,
    secrets=[webhook_secret],
)
def run_gpu_probe(job: dict) -> dict:
    started = time.perf_counter()
    started_at = _utc_now()
    job_id = str(job["job_id"])
    scene_name = str(job.get("scene_name") or "smoke-test")
    callback_url = str(job["callback_url"])
    target_label = GPU_TYPE if GPU_TYPE else "CPU 冒烟模式"

    try:
        _post_callback(
            callback_url,
            {
                "job_id": job_id,
                "status": "running",
                "progress": 35,
                "message": f"Modal {target_label} 容器已就绪，正在检测算力环境…",
            },
        )

        probe_info = _probe_nvidia_gpu() if GPU_TYPE else _probe_cpu_fallback()
        mode = probe_info.get("mode", "gpu_smoke")
        duration_ms = round((time.perf_counter() - started) * 1000)
        primary = probe_info.get("primary_gpu") or {}
        gpu_name = primary.get("name", "unknown")

        result = {
            "stage": "gpu_smoke_probe",
            "mode": mode,
            "scene_name": scene_name,
            "gpu_name": gpu_name,
            "cuda_version": probe_info["cuda_version"],
            "driver_version": primary.get("driver_version", "unknown"),
            "memory_total_mib": primary.get("memory_total_mib"),
            "memory_free_mib": primary.get("memory_free_mib"),
            "gpu_count": probe_info["gpu_count"],
            "cpu_count": probe_info.get("cpu_count", os.cpu_count()),
            "hostname": socket.gethostname(),
            "python_version": platform.python_version(),
            "platform": platform.platform(),
            "started_at": started_at,
            "finished_at": _utc_now(),
            "duration_ms": duration_ms,
        }

        summary = (
            f"GPU 实测完成：{gpu_name} · CUDA {probe_info['cuda_version']} · {duration_ms} ms"
            if GPU_TYPE
            else f"CPU 链路实测完成（{result['cpu_count']} vCPU · 可用内存 {result['memory_free_mib']} MiB）· {duration_ms} ms"
        )
        _post_callback(
            callback_url,
            {
                "job_id": job_id,
                "status": "completed",
                "progress": 100,
                "message": summary,
                "result": result,
            },
        )
        return result
    except Exception as exc:
        try:
            _post_callback(
                callback_url,
                {
                    "job_id": job_id,
                    "status": "failed",
                    "progress": 100,
                    "message": "算力任务执行失败",
                    "error": f"{type(exc).__name__}: {exc}",
                },
            )
        except Exception:
            pass
        raise


@app.function(
    image=image,
    cpu=0.25,
    memory=256,
    timeout=30,
    min_containers=0,
    max_containers=MAX_CONTAINERS,
    scaledown_window=SCALEDOWN_WINDOW,
    secrets=[webhook_secret],
)
@modal.asgi_app()
def api():
    from starlette.applications import Starlette
    from starlette.responses import JSONResponse
    from starlette.routing import Route

    async def health(request):
        return JSONResponse(
            {
                "ok": True,
                "service": APP_NAME,
                "gpu_target": GPU_TYPE or "CPU (free-tier smoke)",
                "gpu_enabled": bool(GPU_TYPE),
                "timestamp": _utc_now(),
            }
        )

    async def dispatch(request):
        expected = os.environ.get("MODAL_TRIGGER_TOKEN", "")
        if not expected:
            return JSONResponse(
                {"detail": "MODAL_TRIGGER_TOKEN is not configured"}, status_code=500
            )
        authorization = request.headers.get("authorization", "")
        provided = (
            authorization.removeprefix("Bearer ").strip()
            if authorization.startswith("Bearer ")
            else ""
        )
        if not hmac.compare_digest(provided, expected):
            return JSONResponse({"detail": "Invalid trigger token"}, status_code=401)

        try:
            payload = await request.json()
        except Exception:
            return JSONResponse({"detail": "Invalid JSON body"}, status_code=400)

        job_id = str(payload.get("job_id") or "").strip()
        callback_url = str(payload.get("callback_url") or "").strip()
        scene_name = str(payload.get("scene_name") or "smoke-test").strip()[:64]

        if not job_id:
            return JSONResponse({"detail": "Missing job_id"}, status_code=400)
        if not _is_allowed_callback(callback_url):
            return JSONResponse({"detail": "Invalid callback_url"}, status_code=400)

        call = run_gpu_probe.spawn(
            {
                "job_id": job_id,
                "scene_name": scene_name,
                "callback_url": callback_url,
            }
        )
        return JSONResponse(
            {
                "accepted": True,
                "job_id": job_id,
                "modal_call_id": call.object_id,
                "gpu_target": GPU_TYPE or "CPU (free-tier smoke)",
                "gpu_enabled": bool(GPU_TYPE),
            },
            status_code=202,
        )

    return Starlette(
        routes=[
            Route("/health", health, methods=["GET"]),
            Route("/dispatch", dispatch, methods=["POST"]),
        ]
    )
