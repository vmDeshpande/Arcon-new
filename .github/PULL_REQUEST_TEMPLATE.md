# Pull Request Template

Thank you for contributing to Arcon. Please read
[CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## Summary

Briefly describe what this pull request does and why.

## Motivation and Context

What problem does this solve? Link to any related issues.

## Architecture Affected

Which subsystems does this touch? (Persona, cognition, memory, language,
LLM, tools, infrastructure)

## Implementation Details

Describe the implementation approach and any notable decisions.

## Tests Performed

List the tests you ran and their results (`npm test`, focused test
files, etc.).

## Documentation Updated

List any documentation files you updated, or state "None" if no
behavioral or architectural change was made.

## Known Limitations

Describe any known limitations or edge cases.

## Security and Authority Implications

Does this change affect Persona independence, cognitive authority,
provenance, tool authorization, or model-provider boundaries?

## Checklist

- [ ] I read the relevant architecture documentation.
- [ ] I preserved cognitive authority boundaries.
- [ ] I preserved provenance and validation requirements.
- [ ] I added or updated tests.
- [ ] I updated documentation where needed.
- [ ] I did not include secrets or local data.
- [ ] I verified the final diff.
