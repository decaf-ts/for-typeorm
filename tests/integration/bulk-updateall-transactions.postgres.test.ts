import {
  createPostgresHarness,
  runDialectSuite,
} from "./bulk-updateall-transactions.fixtures";

runDialectSuite("postgres", createPostgresHarness());
