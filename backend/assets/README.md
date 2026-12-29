# Assets shipped with the hub

`common-passwords.txt`: passwords that are refused (WAVE8_PLAN §5.1).

- Source: [danielmiessler/SecLists](https://github.com/danielmiessler/SecLists), commit `6b02d1ce`,
  `Pwdb_top-1000000.txt`. MIT licence, in `SecLists-LICENSE.txt`.
- Kept: only entries of 10 to 64 characters with no `@`.
- Format: lower case, sorted by bytes, one per line. The hub searches it by halving, so keep it sorted.
