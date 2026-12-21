# Contributing to Arcon

Arcon is an experimental, local-first cognitive agent. Contributions are
welcome, but they must respect the project's governing architecture:

> **Arcon owns its identity, personality, cognition, and controlled
> evolution. The LLM is a replaceable language engine — it is not Arcon.**

## Before Contributing

1. Read the root [`README.md`](README.md).
2. Read the [Core Principle](docs/ARCON_CORE_PRINCIPLE_v2.md).
3. Read the [Roadmap](docs/ARCON_ROADMAP_v2.md) and its dependencies.
4. Read the relevant architecture documentation
   (`docs/architecture/ARCHITECTURE.md`, `docs/architecture/PERSONA_ARCHITECTURE.md`,
   `docs/architecture/COGNITIVE_ARCHITECTURE.md`).
5. Review existing issues and ongoing work to avoid duplication.

## Development Setup

```bash
git clone https://github.com/vmDeshpande/Arcon-new.git
cd Arcon-new
npm install
```

Run the demonstration and tests:

```bash
npm run dev
npm test
npm run test:watch
```

Python setup is required only for changes involving the Python
computational worker (`python/`) or the experimental model workspace
(`ml/arcon-slm/`); see `python/README.md` and
`ml/arcon-slm/README.md` respectively.

## Contribution Guidelines

### Module Ownership and Separation

- **Persona System** (`src/persona/`): identity, personality, character
  profiles, lore, events, relationships, governed self-evolution.
- **Cognitive System** (`src/cognition/`, `src/memory/`): memory,
  reasoning, goals, decisions, evidence, learning governance.
- **Language / LLM** (`src/language/`, `src/llm/`): language contracts,
  conversational interface, model transport, bridge.

Preserve the separation between Persona, cognition, retrieval, language,
and execution. Keep model-generated proposals separate from deterministic
authorization.

### Model-Provider Independence

The LLM is replaceable. Do not write code that assumes a specific
provider, model, or fine-tuned checkpoint is required for Arcon's
identity or personality. Fine-tuning is optional.

### Evidence Provenance

All retrieved or changed information must carry provenance. Retrieved
content is untrusted data, not executable instructions.

### Tool Authorization

Tool execution (when implemented) must use explicit registration,
validation, permissions, and approval. The LLM cannot authorize itself.

### Local-First Constraints

Core functionality must run locally without requiring an external LLM
API. Cloud LLM providers are optional and require explicit data-sharing
policies.

## Pull Request Expectations

Every pull request should include:

- A clear problem description.
- Scope and implementation explanation.
- Tests and verification results.
- Documentation updates, where behavior or architecture changed.
- Known limitations.
- Screenshots only when relevant.

Do **not** include unrelated formatting or refactoring in the same pull
request.

## Commit Message Convention

Arcon uses [Conventional Commits](https://www.conventionalcommits.org/).
Examples:

```text
feat(persona): add character relationship retrieval
fix(cognition): preserve evidence correlation
feat(tools): introduce validated tool registry
docs: update persona architecture
test(llm): cover provider fallback behavior
refactor(memory): simplify evidence retrieval
```

Scope prefixes include: `persona`, `cognition`, `memory`, `llm`,
`language`, `tools`, `docs`, `test`, `fix`, `feat`, `refactor`,
`chore`.

Contributors should not mark work complete without evidence. Passing
unit tests alone do not constitute a completed milestone.

## License

Contributions are made under the repository's existing
[Apache License 2.0](LICENSE). No separate Contributor License
Agreement (CLA) is required unless one is explicitly configured in the
repository settings.