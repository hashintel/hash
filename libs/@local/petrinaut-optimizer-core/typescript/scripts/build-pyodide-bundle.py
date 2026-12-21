# /// script
# requires-python = ">=3.14.10,<3.15"
# dependencies = ["pip==26.3", "pyodide-lock[wheel]==0.2.1"]
# ///
"""Build `pyodide-bundle/`, a directory a web host can serve as Pyodide's `indexURL`.

It holds Pyodide's runtime files from the npm `pyodide` package, the wheels the optimizer
loads, and a `pyodide-lock.json` from which `pyodide.loadPackage("optuna")` loads them:

1. pip downloads every wheel named in the Python package's `pyodide-requirements.txt` and
   checks it against the sha256 committed there. A wheel that npm `pyodide`'s lock also
   lists must match its file name and sha256 there, since the browser checks it against
   that entry.
2. pyodide-lock adds the other wheels to npm `pyodide`'s lock, which is then trimmed to the
   bundled packages.

With `--compile`, it regenerates `pyodide-requirements.txt` with `uv pip compile` instead,
pinning Optuna to the version in the repository's `uv.lock`.
"""

import hashlib
import json
import shutil
import subprocess  # ruff: ignore[suspicious-subprocess-import] - runs pinned tools (node, uv, pip) with fixed arguments
import sys
import tempfile
import tomllib
from pathlib import Path

from packaging.utils import canonicalize_name, parse_wheel_filename
from pyodide_lock.spec import PyodideLockSpec
from pyodide_lock.utils import add_wheels_to_spec

package_root = Path(__file__).resolve().parent.parent
repository_root = package_root.parents[3]
requirements_path = package_root.parent / "python" / "pyodide-requirements.txt"
bundle_path = package_root / "pyodide-bundle"

root_packages = ["optuna"]
# Optuna declares these for its database storage, which the in-memory study never imports.
excluded_packages = ["alembic", "sqlalchemy"]
core_files = ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip"]
lock_command = "yarn workspace @local/petrinaut-optimizer-core lock:pyodide"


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


def npm_pyodide() -> tuple[Path, str, PyodideLockSpec]:
    """Return the npm `pyodide` package's directory, its version and its lock."""
    package_json = Path(
        run(
            [executable("node"), "--print", "require.resolve('pyodide/package.json')"],
            cwd=package_root,
        ).strip()
    )
    version = str(json.loads(package_json.read_text(encoding="utf-8"))["version"])
    return (
        package_json.parent,
        version,
        PyodideLockSpec.from_json(package_json.parent / "pyodide-lock.json"),
    )


def platform_args(lock: PyodideLockSpec) -> tuple[str, str]:
    """Return the Pyodide ABI and the Python minor version for this Pyodide."""
    if lock.info.abi_version is None:
        msg = "npm pyodide's pyodide-lock.json has no info.abi_version"
        raise SystemExit(msg)
    return lock.info.abi_version, ".".join(lock.info.python.split(".")[:2])


def locked_version(package: str) -> str:
    """Return the version of `package` in the repository's `uv.lock`."""
    uv_lock = tomllib.loads((repository_root / "uv.lock").read_text(encoding="utf-8"))
    for entry in uv_lock["package"]:
        if canonicalize_name(entry["name"]) == canonicalize_name(package):
            return str(entry["version"])
    msg = f"{package} is not in uv.lock"
    raise SystemExit(msg)


def compile_requirements(pyodide_version: str, npm_lock: PyodideLockSpec) -> None:
    abi, python_minor = platform_args(npm_lock)
    distribution_url = f"https://cdn.jsdelivr.net/pyodide/v{pyodide_version}/full"
    with tempfile.TemporaryDirectory() as work:
        requirements_in = Path(work, "requirements.in")
        requirements_in.write_text(
            "\n".join(f"{name}=={locked_version(name)}" for name in root_packages),
            encoding="utf-8",
        )
        constraints = Path(work, "constraints.txt")
        constraints.write_text(
            "\n".join(
                f"{name} @ {distribution_url}/{package.file_name}"
                for name, package in npm_lock.packages.items()
                if package.file_name.endswith(".whl")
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
            f"--python-platform=wasm32-pyemscripten_{abi}",
            f"--python-version={python_minor}",
            f"--constraints={constraints}",
            f"--excludes={excludes}",
            f"--custom-compile-command={lock_command}",
            f"--output-file={requirements_path}",
            str(requirements_in),
        ])


def build_bundle(npm_root: Path, npm_lock: PyodideLockSpec) -> None:
    abi, python_minor = platform_args(npm_lock)
    with tempfile.TemporaryDirectory(dir=package_root) as work:
        staging = Path(work, "pyodide-bundle")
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
            f"--dest={staging}",
        ])
        wheels = {
            canonicalize_name(parse_wheel_filename(wheel.name)[0]): wheel
            for wheel in staging.glob("*.whl")
        }
        missing_roots = [name for name in root_packages if canonicalize_name(name) not in wheels]
        if missing_roots:
            msg = f"pyodide-requirements.txt does not pin {missing_roots}; run `{lock_command}`"
            raise SystemExit(msg)

        extra_wheels: list[Path] = []
        for name, wheel in sorted(wheels.items()):
            expected = npm_lock.packages.get(name)
            if expected is None:
                extra_wheels.append(wheel)
                continue
            with wheel.open("rb") as file:
                sha256 = hashlib.file_digest(file, "sha256").hexdigest()
            if wheel.name != expected.file_name or sha256 != expected.sha256:
                msg = (
                    f"pyodide-requirements.txt pins {wheel.name}, but npm pyodide's lock lists "
                    f"{expected.file_name} with another sha256; run `{lock_command}`"
                )
                raise SystemExit(msg)

        lock = add_wheels_to_spec(
            npm_lock, extra_wheels, base_path=staging, ignore_missing_dependencies=True
        )
        lock.packages = {
            name: package
            for name, package in lock.packages.items()
            if canonicalize_name(name) in wheels
        }
        for package in lock.packages.values():
            package.depends = [
                dependency
                for dependency in package.depends
                if canonicalize_name(dependency) not in excluded_packages
            ]
            unbundled = [
                dependency
                for dependency in package.depends
                if canonicalize_name(dependency) not in wheels
            ]
            if unbundled:
                msg = (
                    f"{package.name} depends on {unbundled}, which pyodide-requirements.txt "
                    f"does not pin; run `{lock_command}`"
                )
                raise SystemExit(msg)

        lock.to_json(staging / "pyodide-lock.json")
        for file_name in core_files:
            shutil.copy2(npm_root / file_name, staging / file_name)
        shutil.rmtree(bundle_path, ignore_errors=True)
        staging.rename(bundle_path)


def main() -> None:
    npm_root, pyodide_version, npm_lock = npm_pyodide()
    if sys.argv[1:] == ["--compile"]:
        compile_requirements(pyodide_version, npm_lock)
    else:
        build_bundle(npm_root, npm_lock)


if __name__ == "__main__":
    main()
