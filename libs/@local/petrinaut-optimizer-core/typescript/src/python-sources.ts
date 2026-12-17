import initSource from "../../python/src/petrinaut_optimizer_core/__init__.py?raw";
import askTellSource from "../../python/src/petrinaut_optimizer_core/ask_tell.py?raw";
import descriptionSource from "../../python/src/petrinaut_optimizer_core/description.py?raw";
import importanceSource from "../../python/src/petrinaut_optimizer_core/importance.py?raw";
import pyodideEntrySource from "../../python/src/petrinaut_optimizer_core/pyodide_entry.py?raw";
import reportsSource from "../../python/src/petrinaut_optimizer_core/reports.py?raw";
import studySource from "../../python/src/petrinaut_optimizer_core/study.py?raw";

/** The optimizer's Python package, keyed by path relative to the import root. */
export const optimizerPythonSources: Readonly<Record<string, string>> = {
  "petrinaut_optimizer_core/__init__.py": initSource,
  "petrinaut_optimizer_core/description.py": descriptionSource,
  "petrinaut_optimizer_core/study.py": studySource,
  "petrinaut_optimizer_core/ask_tell.py": askTellSource,
  "petrinaut_optimizer_core/importance.py": importanceSource,
  "petrinaut_optimizer_core/pyodide_entry.py": pyodideEntrySource,
  "petrinaut_optimizer_core/reports.py": reportsSource,
};
