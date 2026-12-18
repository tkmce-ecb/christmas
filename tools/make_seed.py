"""Turn the class list (.docx) into a JSON seed file for Firestore.

Usage:  pip install python-docx
        python tools/make_seed.py "List_of_students.docx"

The output (seed_students.json) contains real names: never upload it to a public repo.
"""
import json
import sys
from pathlib import Path

from docx import Document


def read_names(path):
    doc = Document(path)
    cells = [row.cells[0].text for table in doc.tables for row in table.rows]
    return [" ".join(c.split()).upper() for c in cells if c.strip()]


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    names = read_names(sys.argv[1])
    if not names:
        sys.exit("No names found in the document's table.")
    if len(names) > 99:
        sys.exit("Roll numbers have two digits, so at most 99 students are supported.")
    if len(set(names)) != len(names):
        sys.exit("The list has a duplicate name. Make each name unique first.")

    students = [{"roll_no": i, "name": n} for i, n in enumerate(names, 1)]
    out = Path(__file__).resolve().parent.parent / "seed_students.json"
    out.write_text(json.dumps(students, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{len(names)} students written to {out}")


if __name__ == "__main__":
    main()
