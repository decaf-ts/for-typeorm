import {
  createMysqlHarness,
  runDialectSuite,
} from "./bulk-updateall-transactions.fixtures";

runDialectSuite("mysql", createMysqlHarness());
