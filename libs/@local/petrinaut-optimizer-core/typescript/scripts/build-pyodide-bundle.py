# /// script
# requires-python = ">=3.14.10,<3.15"
# dependencies = ["pip==26.3", "pyodide-lock[wheel]==0.2.1"]
# ///
"""Build `pyodide-bundle/`, a directory a web host can serve as Pyodide's `indexURL`.

It holds Pyodide's runtime files from the npm `pyodide` package, the wheels the optimizer
loads, and a `pyodide-lock.json` from which `pyodide.loadPackage` loads them:

1. pip downloads every wheel named in `pyodide-requirements.txt` and checks it against the
   sha256 committed there, constrained to the versions in `../python/runtime-lock.json` and
   in npm `pyodide`'s lock, so a mismatch fails here.
2. pyodide-lock's `UvPipCompile` adds Optuna and colorlog to npm `pyodide`'s lock, resolving
   with uv against the downloaded wheels only.

It lists the bundle's files in `pyodide-bundle-files.json`.

With `--compile`, it regenerates `pyodide-requirements.txt` with `uv pip compile` instead.
"""

import json
import shutil
import subprocess  # ruff: ignore[suspicious-subprocess-import] - runs pinned tools (node, uv, pip) with fixed arguments
import sys
import tempfile
from pathlib import Path

from packaging.utils import canonicalize_name, parse_wheel_filename
from pyodide_lock.uv_pip_compile import UvPipCompile

package_root = Path(__file__).resolve().parent.parent
runtime_lock_path = package_root.parent / "python" / "runtime-lock.json"
requirements_path = package_root / "pyodide-requirements.txt"
bundle_path = package_root / "pyodide-bundle"
# The bundle's files, which hosts copy by name: a Turbo cache hit restores the bundle
# over a directory without removing files a previous build left there.
bundle_files_path = package_root / "pyodide-bundle-files.json"

# Optuna declares these for its database storage, which the in-memory study never imports.
excluded_packages = ["alembic", "sqlalchemy"]

core_files = ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip"]


def executable(name: str) -> str:
    path = shutil.which(name)
    if path is None:
        msg = f"{name} is not on PATH"
        raise SystemExit(msg)
    return path


def run(args: list[str], cwd: Path | None = None) -> str:
    return subprocess.run(  # ruff: ignore[subprocess-without-shell-equals-true] - fixed tools; arguments come from committed files
        args, cwd=cwd, check=True, stdout=subprocess.PIPE, text=True
    ).stdout


def read_inputs() -> tuple[dict, Path, dict]:
    runtime_lock = json.loads(runtime_lock_path.read_text(encoding="utf-8"))
    npm_package_json = run(
        [executable("node"), "--print", "require.resolve('pyodide/package.json')"],
        cwd=package_root,
    ).strip()
    npm_root = Path(npm_package_json).parent
    npm_version = json.loads(Path(npm_package_json).read_text(encoding="utf-8"))["version"]
    if npm_version != runtime_lock["pyodide"]:
        msg = (
            f"The npm pyodide package is {npm_version}, "
            f"but the optimizer's runtime lock pins Pyodide {runtime_lock['pyodide']}"
        )
        raise SystemExit(msg)
    npm_lock = json.loads((npm_root / "pyodide-lock.json").read_text(encoding="utf-8"))
    return runtime_lock, npm_root, npm_lock


def distribution_closure(runtime_lock: dict, npm_lock: dict) -> list[str]:
    """Return the distribution packages the runtime lock names, with everything they depend on."""
    names: list[str] = []
    pending = list(runtime_lock["pyodideDistributionPackages"])
    while pending:
        name = pending.pop()
        if name not in names:
            names.append(name)
            pending.extend(npm_lock["packages"][name]["depends"])
    return sorted(names)


def platform_args(npm_lock: dict) -> tuple[str, str]:
    """Return uv's `--python-platform` and the Python minor version for this Pyodide."""
    abi = npm_lock["info"]["abi_version"]
    python_minor = ".".join(npm_lock["info"]["python"].split(".")[:2])
    return f"wasm32-pyemscripten_{abi}", python_minor


def compile_requirements(runtime_lock: dict, npm_lock: dict) -> None:
    distribution = distribution_closure(runtime_lock, npm_lock)
    distribution_url = f"https://cdn.jsdelivr.net/pyodide/v{runtime_lock['pyodide']}/full"
    uv_platform, python_minor = platform_args(npm_lock)
    with tempfile.TemporaryDirectory() as work:
        requirements_in = Path(work, "requirements.in")
        requirements_in.write_text(
            "\n".join([
                *(f"{name}=={version}" for name, version in runtime_lock["packages"].items()),
                *distribution,
            ]),
            encoding="utf-8",
        )
        constraints = Path(work, "constraints.txt")
        constraints.write_text(
            "\n".join(
                f"{name} @ {distribution_url}/{npm_lock['packages'][name]['file_name']}"
                for name in distribution
            ),
            encoding="utf-8",
        )
        excludes = Path(work, "excludes.txt")
        excludes.write_text("\n".join(excluded_packages), encoding="utf-8")
        run([
            executable("uv"),
            "pip",
            "compile",
            "--quiet",
            "--no-build",
            "--generate-hashes",
            "--no-annotate",
            f"--python-platform={uv_platform}",
            f"--python-version={python_minor}",
            f"--constraints={constraints}",
            f"--excludes={excludes}",
            "--custom-compile-command=yarn workspace @local/petrinaut-optimizer-core lock:pyodide",
            f"--output-file={requirements_path}",
            str(requirements_in),
        ])


def build_bundle(runtime_lock: dict, npm_root: Path, npm_lock: dict) -> None:
    distribution = distribution_closure(runtime_lock, npm_lock)
    pinned_versions = {
        **runtime_lock["packages"],
        **{name: npm_lock["packages"][name]["version"] for name in distribution},
    }
    # The bundle ships npm `pyodide`'s lock entries for the distribution wheels, and the browser
    # checks each wheel against them, so the committed pins must name the same sha256.
    pins = requirements_path.read_text(encoding="utf-8")
    mismatched = [
        name
        for name in distribution
        if f"sha256:{npm_lock['packages'][name]['sha256']}" not in pins
    ]
    if mismatched:
        msg = (
            f"pyodide-requirements.txt does not pin {mismatched} to the sha256 "
            "that the npm pyodide package's lock gives"
        )
        raise SystemExit(msg)
    uv_platform, python_minor = platform_args(npm_lock)
    abi = npm_lock["info"]["abi_version"]
    with tempfile.TemporaryDirectory() as work:
        downloads = Path(work, "wheels")
        constraints = Path(work, "constraints.txt")
        constraints.write_text(
            "\n".join(f"{name}=={version}" for name, version in pinned_versions.items()),
            encoding="utf-8",
        )
        run([
            sys.executable,
            "-m",
            "pip",
            "download",
            "--quiet",
            "--disable-pip-version-check",
            "--no-deps",
            "--require-hashes",
            "--only-binary=:all:",
            f"--platform=pyemscripten_{abi}_wasm32",
            f"--python-version={python_minor}",
            "--implementation=cp",
            f"--abi=cp{python_minor.replace('.', '')}",
            f"--requirement={requirements_path}",
            f"--constraint={constraints}",
            f"--dest={downloads}",
        ])
        wheels = {
            canonicalize_name(parse_wheel_filename(wheel.name)[0]): wheel
            for wheel in downloads.glob("*.whl")
        }
        if set(wheels) != {canonicalize_name(name) for name in pinned_versions}:
            msg = (
                f"pyodide-requirements.txt pins {sorted(wheels)}, but the runtime lock and its "
                f"distribution dependencies need {sorted(pinned_versions)}; "
                "run `yarn workspace @local/petrinaut-optimizer-core lock:pyodide`"
            )
            raise SystemExit(msg)

        shutil.rmtree(bundle_path, ignore_errors=True)
        bundle_path.mkdir()
        for file in [*core_files, "pyodide-lock.json"]:
            shutil.copy2(npm_root / file, bundle_path / file)
        for name in distribution:
            shutil.copy2(wheels[canonicalize_name(name)], bundle_path)

        UvPipCompile(
            input_path=bundle_path / "pyodide-lock.json",
            input_base_url=f"https://cdn.jsdelivr.net/pyodide/v{runtime_lock['pyodide']}/full",
            wheels=[wheels[canonicalize_name(name)] for name in runtime_lock["packages"]],
            excludes=excluded_packages,
            python_platform=uv_platform,
            uv_path=Path(executable("uv")),
            extra_uv_args=["--offline"],
        ).update()

    bundle_files_path.write_text(
        json.dumps(sorted(file.name for file in bundle_path.iterdir()), indent=2) + "\n",
        encoding="utf-8",
    )


def main() -> None:
    runtime_lock, npm_root, npm_lock = read_inputs()
    if sys.argv[1:] == ["--compile"]:
        compile_requirements(runtime_lock, npm_lock)
    else:
        build_bundle(runtime_lock, npm_root, npm_lock)


if __name__ == "__main__":
    main()
