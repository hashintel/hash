# Third-party notices

This app is licensed under the [GNU AGPL 3.0](LICENSE.md). It includes code ported from the MIT-licensed package below, whose copyright and permission notice is reproduced in full in `licenses/`.

| Files                                                 | Ported from                                                                                       | License                                                              |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `src/storage/postgres/postgres-storage.ts`            | `SqliteStorage` (`dist/storage/sqlite/storage.js`) in `@earendil-works/pi-durable` 1.5.0          | [MIT](licenses/pi-durable-MIT.txt). Copyright (c) 2026 Earendil Inc. |
| `src/storage/postgres/postgres-storage/migrations.ts` | The SQLite migrations (`dist/storage/sqlite/migrations.js`) in `@earendil-works/pi-durable` 1.4.0 | [MIT](licenses/pi-durable-MIT.txt). Copyright (c) 2026 Earendil Inc. |

Both files carry Pi Durable's SQLite storage over to Postgres through `pg`; the upstream source is [earendil-works/pi](https://github.com/earendil-works/pi).
