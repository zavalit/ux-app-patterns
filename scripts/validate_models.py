"""Validate the YAML-LD closure of each app and example against the pinned Editor's Draft."""
import json
from pathlib import Path
from urllib.parse import urlparse

import yaml
from pyshacl import validate
from rdflib import Dataset, Graph, Namespace, RDF, URIRef

ROOT = Path(__file__).resolve().parents[1]
VENDOR = ROOT / "vendor/ujg-ed"
BASE = "https://ujg.specs.openuji.org/ed/ns/"
CORE = Namespace(BASE + "core#")


class UniqueKeys(yaml.SafeLoader):
    def construct_mapping(self, node, deep=False):
        result = super().construct_mapping(node, deep)
        if len(result) != len(node.value):
            raise ValueError(f"Duplicate YAML key on line {node.start_mark.line + 1}")
        return result


def validate_app(app):
    directory = app / "model"
    pending = [directory / "model.yamlld"]
    seen, modules, definitions, references = set(), set(), set(), set()
    data = Dataset(default_union=True)
    shapes = Graph()
    while pending:
        source = pending.pop().resolve()
        if source in seen:
            continue
        if not source.is_relative_to(directory) or not source.is_file():
            raise ValueError(f"Unresolved model import {source}")
        seen.add(source)
        doc = yaml.load(source.read_text(), Loader=UniqueKeys)
        if doc.get("type") != "UJGDocument" or doc["id"] in definitions:
            raise ValueError(f"Invalid document identity: {source}")
        definitions.add(doc["id"])
        pending.extend(source.parent / href for href in doc.get("imports", []))
        contexts, terms = [], {}
        for url in doc["@context"]:
            if not url.startswith(BASE) or not url.endswith(".context.jsonld"):
                raise ValueError(f"Unpinned context {url}")
            module = url.removeprefix(BASE).removesuffix(".context.jsonld")
            context = json.loads((VENDOR / (module + ".context.jsonld")).read_text())["@context"]
            contexts.append(context)
            terms.update(context)
            modules.add(module)
        membership = data.graph(URIRef(source.as_uri() + "#membership"))
        def inspect(node):
            if not isinstance(node, dict) or node.get("type") not in terms:
                raise ValueError(f"Missing definition or unknown type in {source}")
            ident = node.get("id", "")
            if not urlparse(ident).scheme or ident in definitions:
                raise ValueError(f"Duplicate or relative definition {ident} in {source}")
            definitions.add(ident)
            membership.add((URIRef(doc["id"]), CORE.members, URIRef(ident)))
            for key, value in node.items():
                if key not in terms or key == "members":
                    raise ValueError(f"Unsupported declaration {key} in {source}")
                for item in value if isinstance(value, list) else [value]:
                    if key == "extensions":
                        continue
                    if isinstance(item, dict):
                        inspect(item)
                    elif isinstance(terms[key], dict) and terms[key].get("@type") == "@id":
                        references.add(item)
        for node in doc.get("nodes", []):
            inspect(node)
        if set(doc) - {"@context", "id", "type", "nodes", "imports"}:
            raise ValueError(f"Unsupported document property in {source}")
        doc["@context"] = contexts
        data.default_graph.parse(data=json.dumps(doc), format="json-ld", publicID=source.as_uri())
    if seen != set(directory.rglob("*.yamlld")):
        raise ValueError(f"Unreachable model document in {app.name}")
    if modules & {"observability", "scenario"}:
        modules.add("condition")
    for module in sorted(modules):
        data.default_graph.parse(VENDOR / (module + ".ttl"), format="turtle")
        shapes.parse(VENDOR / (module + ".shape.ttl"), format="turtle")
    # The specification declares some nodes itself, such as the standard modalities and kinds of moves.
    declared = {str(node) for node in data.default_graph.subjects(RDF.type) if str(node).startswith(BASE)}
    if references - definitions - declared:
        raise ValueError(f"Unresolved references: {references - definitions - declared}")
    for prefix, uri in shapes.namespaces():
        data.bind(prefix, uri)
    ok, _, report = validate(data, shacl_graph=shapes, inference="none", advanced=True)
    if not ok:
        raise ValueError(str(report))
    print(f"{app.name}: {len(seen)} documents, {len(definitions)} definitions, SHACL passed", flush=True)


if __name__ == "__main__":
    for directory in ("apps", "examples"):
        for app in sorted((ROOT / directory).iterdir()):
            validate_app(app)
