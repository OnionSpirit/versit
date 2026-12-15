// Fixed, local examples only. A tuple represents the old and new sides of one row.
export type Row = string | [string | null, string | null];
export type Change = {
  path: string;
  start: number;
  lines: Row[];
  untracked?: boolean;
};
export const files: Change[] = [
  {
    path: "src/cache.rs",
    start: 14,
    lines: [
      "use std::time::Duration;",
      "",
      ["const CAPACITY: usize = 64;", "const CAPACITY: usize = 256;"],
      [null, "const TTL: u64 = 300;"],
      "",
      "impl Cache {",
      "    pub fn new() -> Self {",
      "        Self {",
      "            capacity: CAPACITY,",
      [
        "            ttl: None,",
        "            ttl: Some(Duration::from_secs(TTL)),",
      ],
      "        }",
      "    }",
      "",
      "    pub fn is_expired(&self) -> bool {",
      ["        false", "        self.ttl.is_some_and(|ttl| {"],
      [null, "            self.created.elapsed() >= ttl"],
      [null, "        })"],
      "    }",
      "}",
    ],
  },
  {
    path: "src/lib.rs",
    start: 1,
    lines: [
      "mod cache;",
      "mod client;",
      "",
      [null, "pub use cache::Cache;"],
      "pub use client::Client;",
    ],
  },
  {
    path: "Cargo.toml",
    start: 1,
    lines: [
      "[package]",
      'name = "orbit"',
      ['version = "0.3.0"', 'version = "0.4.0"'],
      'edition = "2024"',
    ],
  },
  {
    path: "README.md",
    start: 1,
    lines: [
      "# Orbit",
      "",
      ["A lightweight HTTP client.", "An HTTP client with response caching."],
      "",
      [null, "Cached responses expire after five minutes."],
    ],
  },
  {
    path: "tests/expiry.rs",
    start: 1,
    untracked: true,
    lines: [
      "use orbit::Cache;",
      "",
      "#[test]",
      "fn fresh_cache_is_valid() {",
      "    assert!(!Cache::new().is_expired());",
      "}",
    ].map((line) => [null, line]),
  },
  {
    path: "notes.md",
    start: 1,
    untracked: true,
    lines: [
      [null, "# Release 0.4"],
      [null, ""],
      [null, "- Response caching"],
    ],
  },
];
export const history = [
  ["dc14c3a", "Добавить повтор запросов", "Иван", "14:32"],
  ["b702d9c", "Обновить документацию", "Анна", "12:05"],
  ["e1d6547", "Объединить ветку feature/client", "Иван", "Вчера"],
  ["8ab258d", "Добавить таймаут для клиента", "Анна", "Вчера"],
  ["7ae634c", "Настроить журнал запросов", "Иван", "12 дек"],
  ["0035cf2", "Создать проект Orbit", "Иван", "11 дек"],
];
export function stats(file: Change) {
  let add = 0,
    del = 0;
  for (const row of file.lines)
    if (typeof row !== "string") {
      if (row[0] !== null) del++;
      if (row[1] !== null) add++;
    }
  return { add, del };
}
