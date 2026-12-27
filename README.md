![Banner](./workdocs/assets/decaf-logo.svg)

# Decaf.ts — TypeORM Integration

A thin, focused TypeORM-backed adapter that plugs Decaf.ts models, repositories and query primitives into relational databases via TypeORM, keeping the same API you use across other Decaf adapters. It provides:
- TypeORMAdapter: connection management, CRUD/bulk ops, raw SQL, sequence support, index generation, error translation
- TypeORMRepository: typed CRUD with validation, context/flags, observers, and access to the native TypeORM repository
- Query layer: TypeORMStatement and TypeORMPaginator for translating Decaf statements to TypeORM options/builders and paginating results
- Decorator wiring: automatically wires Decaf decorators to TypeORM metadata on import (no need to use TypeORM decorators directly)
- Utilities and types: constants, operator translation, eager-relation splitting, and helpers like convertJsRegexToPostgres

> Release docs refreshed on 2025-11-26. See [workdocs/reports/RELEASE_NOTES.md](./workdocs/reports/RELEASE_NOTES.md) for ticket summaries.

![Licence](https://img.shields.io/github/license/decaf-ts/for-typeorm.svg?style=plastic)
![GitHub language count](https://img.shields.io/github/languages/count/decaf-ts/for-typeorm?style=plastic)
![GitHub top language](https://img.shields.io/github/languages/top/decaf-ts/for-typeorm?style=plastic)

[![Build & Test](https://github.com/decaf-ts/for-typeorm/actions/workflows/jest-coverage.yaml/badge.svg?event=pull_request)](https://github.com/decaf-ts/for-typeorm/actions/workflows/jest-coverage.yaml)
[![CodeQL](https://github.com/decaf-ts/for-typeorm/actions/workflows/codeql-analysis.yml/badge.svg)](https://github.com/decaf-ts/for-typeorm/actions/workflows/codeql-analysis.yml)[![Snyk Analysis](https://github.com/decaf-ts/for-typeorm/actions/workflows/snyk-analysis.yaml/badge.svg)](https://github.com/decaf-ts/for-typeorm/actions/workflows/snyk-analysis.yaml)
[![Release](https://github.com/decaf-ts/for-typeorm/actions/workflows/release-on-merge-pr.yml/badge.svg?event=pull_request)](https://github.com/decaf-ts/for-typeorm/actions/workflows/release-on-merge-pr.yml)

![Open Issues](https://img.shields.io/github/issues/decaf-ts/for-typeorm.svg)
![Closed Issues](https://img.shields.io/github/issues-closed/decaf-ts/for-typeorm.svg)
![Pull Requests](https://img.shields.io/github/issues-pr-closed/decaf-ts/for-typeorm.svg)
![Maintained](https://img.shields.io/badge/Maintained%3F-yes-green.svg)

![Forks](https://img.shields.io/github/forks/decaf-ts/for-typeorm.svg)
![Stars](https://img.shields.io/github/stars/decaf-ts/for-typeorm.svg)
![Watchers](https://img.shields.io/github/watchers/decaf-ts/for-typeorm.svg)

![Node Version](https://img.shields.io/badge/dynamic/json.svg?url=https%3A%2F%2Fraw.githubusercontent.com%2Fdecaf-ts%2Ffor-typeorm%2Fmaster%2Fpackage.json&label=Node&query=$.engines.node&colorB=blue)
![NPM Version](https://img.shields.io/badge/dynamic/json.svg?url=https%3A%2F%2Fraw.githubusercontent.com%2Fdecaf-ts%2Ffor-typeorm%2Fmaster%2Fpackage.json&label=NPM&query=$.engines.npm&colorB=purple)

Documentation available [here](https://decaf-ts.github.io/for-typeorm/)

Minimal size: 151.3 KB kb gzipped


# Decaf.ts for TypeORM — Detailed Description

Decaf.ts for TypeORM provides a complete implementation of Decaf.ts' data access abstractions backed by a TypeORM DataSource. It bridges Decaf models, repositories, and query primitives with TypeORM's ORM facilities, while keeping a consistent API across different database adapters in the Decaf.ts ecosystem.

Core capabilities include:
- An Adapter (TypeORMAdapter) that encapsulates connection management, CRUD operations, schema creation helpers, index generation, raw execution, error translation, and wiring of decorators.
- A Repository (TypeORMRepository) that exposes typed CRUD and batch operations for a given Model, validating data via @decaf-ts/db-decorators and @decaf-ts/decorator-validation.
- Query composition via TypeORMStatement, which converts the Decaf.ts core Statement API into TypeORM Find options and QueryBuilder calls. Combined with TypeORMPaginator to paginate results.
- Decorator overrides that mirror TypeORM’s decorators (Entity, Column, PrimaryColumn, PrimaryGeneratedColumn, CreateDateColumn, UpdateDateColumn, JoinColumn, OneToOne, OneToMany, ManyToOne) ensuring compatible metadata is emitted for the adapter.
- Sequence utilities (TypeORMSequence) for generating and reading database sequence values.
- Index generation helpers (generateIndexes) to produce SQL index creation statements based on model metadata.
- Typed constants, enums, and helper types for SQL operators, query containers, and PostgreSQL result shapes.

Architecture and responsibilities

1. Adapter layer
   - TypeORMAdapter is the central integration point. It:
     - Holds a TypeORM DataSource and provides dataSource(), connect(), createDatabase(), createUser(), and related helpers.
     - Implements CRUD over entities: create, read, update, delete, and their batch counterparts (createAll, readAll, updateAll, deleteAll).
     - Provides Statement(), Sequence(), Repository() factories returning TypeORM-specific implementations.
     - Indexing support via index(models) which uses generateIndexes to build SQL statements for indexes.
     - Raw execution via raw({ query, values }).
     - Error translation through parseError() mapping DB errors to Decaf.ts errors.
     - Schema is generated by TypeORM from decorator-registered metadata (via `synchronize`/migrations); internal per-driver DDL helpers (parseTypeToDriver, parseValidationToDriver, parseRelationsToDriver) remain as dead code and are not on the schema path.
     - Decoration() static initializer: wires Decaf.ts model decorators and relation metadata to TypeORM’s metadata storage using the overrides in src/overrides. The module calls `TypeORMAdapter.decoration()` and sets the current adapter flavour (`Adapter.setCurrent(TypeORMFlavour)`) at load time; this intentional import-time registration is declared in `package.json` `sideEffects` (the root and `TypeORMAdapter` ESM/CJS entries).

2. Repository layer
   - TypeORMRepository<M> extends the Decaf.ts core Repository and provides:
     - Validation enforcement (enforceDBDecorators) and Context propagation.
     - Standard CRUD and batch operations that delegate to the adapter, applying OperationKeys flags and TypeORMFlags.
     - Query builder access via queryBuilder() to get a TypeORMStatement for fluent querying.

3. Query layer
   - TypeORMStatement<M, R> extends core Statement and composes queries as TypeORM Find options/QueryBuilder calls.
     - build() resolves the internal statement into a TypeORMQuery container.
     - raw() executes a SelectQueryBuilder and returns getMany() results.
     - paginate(size) returns a TypeORMPaginator bound to this statement.
     - translateOperators() maps Decaf.ts Operator/GroupOperator to SQL via TypeORMOperator/TypeORMGroupOperator.
   - TypeORMPaginator<M, R> implements page navigation using TypeORM’s repository.findAndCount with take/skip and maps rows back to models via the adapter’s revert().

4. Decorator wiring (internal)
   - `src/overrides` contains internal functions mirroring TypeORM decorators (Entity, Column, PrimaryColumn, PrimaryGeneratedColumn, CreateDateColumn, UpdateDateColumn, relation decorators) routed through `aggregateOrNewColumn` to avoid duplicate columns and merge options.
   - They are registered by `TypeORMAdapter.decoration()` (called when the package module loads) and are intentionally not re-exported from the package root; consumers use Decaf decorators (`@model`, `@table`, `@pk`, `@column`, `@date`, relations) from `@decaf-ts/core` / `@decaf-ts/decorator-validation`. The intentional load-time registration is declared in `package.json` `sideEffects` so bundlers retain it.

5. Sequences
   - TypeORMSequence implements the Decaf.ts Sequence abstraction using Adapter.raw to query and increment PostgreSQL sequences, parsing values according to the configured type.

6. Index generation
   - generateIndexes(models) inspects Repository.indexes metadata and returns a list of TypeORMQuery statements to create indexes. The Adapter can execute them via raw().

7. Dispatching and events
   - TypeORMDispatch extends core Dispatch to subscribe a TypeORM DataSource to the internal TypeORMEventSubscriber, translating TypeORM entity events (insert/update/delete) into OperationKeys notifications for Decaf.ts observers.
   - TypeORMEventSubscriber listens to afterInsert/afterUpdate/afterRemove, resolves the model from event metadata or entities, and calls adapter.updateObservers. It is internal and not exported from the package root; use TypeORMDispatch or repository observers.

8. Constants, types, and utilities
   - constants: reservedAttributes regex, TypeORMFlavour identifier, TypeORMKeys for common DB keys.
   - query/constants: TypeORMQueryLimit and mappings for TypeORMOperator (comparison operators) and TypeORMGroupOperator (logical operators), plus TypeORMConst.
   - types: SQLOperator enum; TypeORMQuery container; TypeORMFlags; TypeORMTableSpec.
      - utils: convertJsRegexToPostgres() to transform JS RegExp into PostgreSQL POSIX pattern strings.

Typical usage flow

1. Initialize and decorate
   - Import from `@decaf-ts/for-typeorm` index. It calls TypeORMAdapter.decoration() on import to ensure decorators are wired and sets the current adapter flavour to `TypeORMFlavour`. Import no longer registers the package version in `Metadata.libraries()`, and no explicit install facade is needed. This intentional import-time registration is declared in `package.json` `sideEffects` (root and `TypeORMAdapter` ESM/CJS entries).
2. Configure adapter and data source
   - Construct a TypeORMAdapter with DataSourceOptions, then initialize/connect.
3. Define models with decaf-ts decorators, keeping it consistent decorators:
   - use @table() instead of @Entity();
   - use @column() instead of @Column();
   - always use decaf-ts decorators instead of TypeORM decorators. Decaf's will be wired to TypeORM's metadata storage.
4. Use repositories
   - Use Repository.forModel to get a decaf repository for your model.
   - Get a TypeORMRepository native features use repository.nativeRepo().
5. Build queries
   - Using the decaf query api, all queries are guaranteed to use prepared statements via repository.select()
   - Use repository.queryBuilder() to use native typeorm query builder for edge cases or advanced queries.
6. Sequences and indexes
   - Use TypeORMSequence for sequence values and generateIndexes to pre-create DB indexes.
7. Observe changes
   - Use TypeORMDispatch to subscribe to entity events and update observers in real time.

Error handling

- IndexError signals issues with index generation/handling.
- Adapter.parseError translates TypeORM/DB errors into Decaf.ts error types (ConflictError, NotFoundError, etc.) for consistent error semantics across adapters.

Database and compatibility notes

- The adapter targets TypeORM; many helper utilities assume PostgreSQL (e.g., regex operators, sequence queries). The code converts JS regex to PostgreSQL-compatible patterns and defines raw result typings for Postgres.

Exports overview (primary)

- Classes: TypeORMAdapter, TypeORMRepository, TypeORMDispatch, TypeORMStatement, TypeORMPaginator, TypeORMSequence, TypeORMContextLock, IndexError.
- Adapter options/types: TypeORMAdapterOptions, TypeORMContextSessionBinding, TypeORMSessionSettings, TypeORMContext, TypeORMFlags, TypeORMDriver, SQLOperator, TypeORMQuery, TypeORMTableSpec (from `./types`).
- Query utilities: TypeORMQueryLimit, TypeORMOperator, TypeORMGroupOperator, TypeORMConst, translateOperators.
- Constants: reservedAttributes, TypeORMKeys, TypeORMFlavour.
- Utilities: convertJsRegexToPostgres, splitEagerRelations, generateIndexes.
- Decorator overrides in `src/overrides` (Entity, Column, PrimaryColumn, PrimaryGeneratedColumn, CreateDateColumn, UpdateDateColumn, relation overrides, `aggregateOrNewColumn`) are internal and NOT exported from the package root. `TypeORMEventSubscriber` is also internal.


# How to Use — Decaf.ts for TypeORM

This guide provides practical, TypeScript examples for the public APIs exported by `@decaf-ts/for-typeorm`.

Notes:
- Importing from `@decaf-ts/for-typeorm` runs `TypeORMAdapter.decoration()` automatically, wiring Decaf decorators to TypeORM metadata, and sets the current adapter flavour to `TypeORMFlavour`. This intentional load-time registration is declared in `package.json` `sideEffects` (root and `TypeORMAdapter` ESM/CJS entries).
- Importing the package no longer registers `@decaf-ts/for-typeorm` in `Metadata.libraries()` (and no longer imports `@decaf-ts/core` for static metadata reads); the adapter uses core's free introspection functions internally. There is no `installX()` facade for this package; if you need the library listed, register it explicitly with `Metadata.registerLibrary` (and `Metadata.allowReregistration(true)` if needed).
- Examples mirror the usage found in the package tests under `for-typeorm/tests`.

## Setup the adapter and DataSource

```ts
import { TypeORMAdapter, TypeORMFlavour } from "@decaf-ts/for-typeorm";
import { DataSource, DataSourceOptions } from "typeorm";

// Admin connection (used to create db/user)
const adminOptions: DataSourceOptions = {
  type: "postgres",
  host: "localhost",
  port: 5432,
  username: "postgres",
  password: "password",
  database: "postgres",
};

// App database name and user
const dbName = "app_db";
const appUser = "app_user";
const appPass = "password";

// 1) Connect as admin and prepare database and user
const admin = await TypeORMAdapter.connect(adminOptions);
try {
  await TypeORMAdapter.createDatabase(admin, dbName);
  await TypeORMAdapter.createUser(admin, dbName, appUser, appPass);
  await TypeORMAdapter.createNotifyFunction(admin, appUser);
} finally {
  await admin.destroy();
}

// 2) Application DataSource and adapter
const appOptions: DataSourceOptions = {
  type: "postgres",
  host: "localhost",
  port: 5432,
  username: appUser,
  password: appPass,
  database: dbName,
  synchronize: true,
  logging: false,
};

const adapter = new TypeORMAdapter(appOptions);
await adapter.initialize(); // creates/initializes the TypeORM DataSource
```

## Define a model with Decaf decorators

Use Decaf decorators (@model, @table, @pk, @column, etc.). They are wired to TypeORM automatically by this package.

```ts
import { Model } from "@decaf-ts/decorator-validation";
import { model, ModelArg, required, minlength, maxlength, email, min, max, step, url } from "@decaf-ts/decorator-validation";
import {
  BaseModel,
  table,
  pk,
  column,
  index,
  createdAt,
  updatedAt,
  oneToOne,
  oneToMany,
  manyToOne,
  manyToMany,
  Cascade,
  Repository,
} from "@decaf-ts/core";
import { uses } from "@decaf-ts/decoration";
import { TypeORMFlavour, TypeORMRepository } from "@decaf-ts/for-typeorm";

/**
 * User ↔ Profile: one-to-one
 * User → Post: one-to-many
 * Post → User: many-to-one
 * Post ↔ Tag: many-to-many
 */

@uses(TypeORMFlavour)
@table("app_user")
@model()
class AppUser extends Model {
  @pk({ type: "Number" })
  id!: number;

  @required()
  @column("name")
  @minlength(3)
  @maxlength(255)
  @index()
  name!: string;

  @required()
  @column("email")
  @email()
  @index()
  email!: string;

  @column("is_active")
  isActive: boolean = true;

  @column("created_at")
  @createdAt()
  createdAt: Date;

  // oneToOne: each user has exactly one profile
  @oneToOne(
    () => UserProfile,
    {
      update: Cascade.CASCADE,
      delete: Cascade.NONE,
    },
    true // populate
  )
  @required()
  profile!: UserProfile;

  // oneToMany: user has many posts (inverse in Post.author as manyToOne)
  @oneToMany(
    () => Post,
    {
      update: Cascade.CASCADE,
      delete: Cascade.CASCADE,
    },
    true // populate
  )
  posts?: Post[];

  constructor(arg?: ModelArg<AppUser>) {
    super(arg);
  }
}

@uses(TypeORMFlavour)
@table("user_profile")
@model()
class UserProfile extends Model {
  @pk({ type: "Number" })
  id!: number;

  @column("bio")
  bio?: string;

  @column("age")
  @min(0)
  @max(150)
  @step(1)
  @required()
  age!: number;
  
  @column("avatar_url")
  @url()
  avatarUrl?: string;

  @column("phone")
  @index()
  phone?: string;
  
  @column("created_at")
  @createdAt()
  createdAt: Date;
  
  @column("updated_at")
  @updatedAt()
  updatedAt: Date;

  // Optional back-reference to the user (many projects omit the reverse one-to-one)
  @oneToOne(
    () => AppUser,
    {
      update: Cascade.CASCADE,
      delete: Cascade.CASCADE,
    },
    true
  )
  @required()
  user!: AppUser;

  constructor(arg?: ModelArg<UserProfile>) {
    super(arg)
  }
}

@uses(TypeORMFlavour)
@table("post")
@model()
class Post extends Model {
  @pk({ type: "Number" })
  id!: number;

  @required()
  @column("title")
  @index()
  title!: string;

  @required()
  @column("body")
  body!: string;

  @column("published_at")
  publishedAt?: Date;

  @column("is_published")
  isPublished: boolean = false;

  // manyToOne: each post belongs to a single user (inverse of AppUser.posts)
  @manyToOne(
    () => AppUser,
    {
      update: Cascade.NONE,
      delete: Cascade.NONE,
    },
    false // only one side of the relation can be eager
  )
  author!: AppUser;

  // manyToMany: posts can have many tags and tags can belong to many posts
  @manyToMany(
    () => Tag,
    {
      update: Cascade.NONE,
      delete: Cascade.NONE,
    },
    true // populate
  )
  tags?: Tag[];

  constructor(arg?: ModelArg<Post>) {
    super(arg)
  }
}

@uses(TypeORMFlavour)
@table()
@model()
class Tag extends Model {
  @pk({ type: "Number" })
  id!: number;

  @required()
  @column()
  @index()
  name!: string;

  @column()
  color?: string;

  // Optional reverse manyToMany side
  @manyToMany(
    () => Post,
    {
      update: Cascade.NONE,
      delete: Cascade.NONE,
    },
    true
  )
  posts?: Post[];

  constructor(arg?: ModelArg<Tag>) {
    super(arg)
  }
}

// Example: create a user with profile, posts and tags in one go
const userRepo: TypeORMRepository<AppUser> = Repository.forModel(AppUser);
const tagRepo: TypeORMRepository<Tag> = Repository.forModel(Tag);

const t1 = await tagRepo.create(new Tag({ name: "typescript", color: "#3178C6" }));
const t2 = await tagRepo.create(new Tag({ name: "orm" }));

const createdUser = await userRepo.create(
  new AppUser({
    name: "Alice",
    email: "alice@example.com",
    profile: { 
      bio: "Full-stack dev", 
      phone: "+1-555-1234" 
    },
    posts: [
      {
        title: "Hello World",
        body: "My first post",
        isPublished: true,
        tags: [t1, t2],
      },
      {
        title: "TypeORM Tips",
        body: "Relations and cascading",
        tags: [t1],
      },
    ],
  })
);

// Read back with relations populated (populate=true in decorators)
const fetched = await userRepo.read(createdUser.id);
```

## Repository CRUD operations

```ts
import { Observer, Repository } from "@decaf-ts/core";
import { TypeORMRepository } from "@decaf-ts/for-typeorm";

const repo: TypeORMRepository<AppUser> = Repository.forModel(AppUser);

// Observe changes
const observer: Observer = {
  async refresh(...args) {
    console.log("changed", ...args);
  },
};
repo.observe(observer);

// Create
const created = await repo.create(
  new AppUser({ name: "Alice", email: "alice@example.com", profile: { age: 30 } })
);
// Read
const fetched = await repo.read(created.id);
// Update
created.name = "Alice Doe";
const updated = await repo.update(created);
// Delete
await repo.delete(updated.id);

// Bulk operations
const many = [
  new AppUser({ name: "u1", email: "u1@example.com", profile: { age: 21 } }),
  new AppUser({ name: "u2", email: "u2@example.com", profile: { age: 22 } }),
];
const createdAll = await repo.createAll(many);
const readAll = await repo.readAll(createdAll.map(u => u.id));
const updatedAll = await repo.updateAll(readAll.map(u => ({ ...u, name: u.name + "!" }) as AppUser));
await repo.deleteAll(updatedAll.map(u => u.id));
```

### Delete semantics (`delete()` and `deleteAll()`)

`delete()` loads the record by primary key and removes it through TypeORM's entity-aware `repository.remove()`. `deleteAll()` loads the matching models with `readAll()` and removes them in one `repository.remove()` call; when `ids` is empty it returns an empty array without touching the database, and only models found by `readAll()` are removed and returned.

- **Returned models keep their primary keys.** TypeORM's `remove()` clears the primary key on the entity instances it receives, so the adapter runs `remove()` on prototype-preserving shallow copies and returns the untouched models with their original primary key and fields. Because the copies are shallow, nested relation objects are still shared by reference with the returned models.
- **Transactions and locking.** Outside a `@transactional()` method, `repository.remove()` runs in its own TypeORM-managed transaction. Inside `@transactional()`, the adapter resolves the repository from the active transactional `EntityManager`, so `remove()` reuses the active transaction (and its locks) rather than opening a new one. Always forward the trailing `...args` so the active transaction reaches `delete()` and `deleteAll()`.
- **TypeORM relation cascades participate.** Because `remove()` is entity-aware, TypeORM applies its relation metadata handling — cascades on populated/eager relations and join-table cleanup — according to your relation decorators, in addition to the physical FK rules generated by the decorator mapping. Live PostgreSQL 16 and MySQL 8.4 coverage for single and bulk deletes lives in `tests/integration/typeorm-remove-cascade-matrix.integration.test.ts`.
- **Decaf cascade mechanisms are retained.** The Decaf-level cascade behavior (one-to-one/one-to-many delete hooks, update-path unlinking, FK `SET NULL` reconciliation, and decorate/populate-cache/event semantics) was audited against that live cascade matrix and kept: no public cascade behavior was removed, each mechanism remains active where TypeORM/database behavior has no equivalent, and deletes produce no duplicate DELETE events.

## Transactions (`@transactional` backed by real Postgres transactions)

`@decaf-ts/for-typeorm` overrides `Adapter.transactionLock()` with `TypeORMContextLock`, so any method decorated with `@transactional()` (imported from `@decaf-ts/core`) runs on a dedicated TypeORM `QueryRunner` and issues real `BEGIN`/`COMMIT`/`ROLLBACK` statements against Postgres. No extra code is needed in your own repository methods: `create`/`read`/`update`/`delete`/`createAll`/`readAll`/`deleteAll` already detect the active transaction (via the `Context` they're called with) and route themselves through its transactional connection instead of the adapter's regular pooled connection.

```ts
import { Repository, transactional } from "@decaf-ts/core";
import { TypeORMAdapter, TypeORMRepository } from "@decaf-ts/for-typeorm";
import { User } from "./models/User";

class UserRepository extends TypeORMRepository<User> {
  constructor(adapter: TypeORMAdapter) {
    super(adapter, User);
  }

  @transactional()
  async createPair(first: User, second: User, ...args: any[]): Promise<[User, User]> {
    // both INSERTs run on the SAME Postgres connection, inside ONE transaction
    const created1 = await this.create(first, ...args);
    const created2 = await this.create(second, ...args);
    return [created1, created2];
  }

  @transactional()
  async createPairThenUpdateFirst(
    first: User,
    second: User,
    ...args: any[]
  ): Promise<[User, User]> {
    // nested @transactional call - reuses createPair's transaction, doesn't open a new one
    const [created1, created2] = await this.createPair(first, second, ...args);
    const updated1 = await this.update(
      { ...created1, name: created1.name + " (updated)" } as User,
      ...args
    );
    return [updated1, created2];
  }
}

const repo = new UserRepository(adapter);
// if createPairThenUpdateFirst throws anywhere - including inside the nested createPair call -
// every insert/update it made, at every nesting level, is rolled back together.
const [u1, u2] = await repo.createPairThenUpdateFirst(
  new User({ name: "Alice" }),
  new User({ name: "Bob" })
);
```

As with the base `@transactional()` contract (see `@decaf-ts/core`'s "How to Use" guide), always forward the trailing `...args` between nested `@transactional()` calls and into `create`/`read`/`update`/`delete` - that's how the active `TypeORMContextLock` (and its transactional `EntityManager`) reaches every operation in the call tree.

### What happens under the hood

*   **First entry** into the outermost `@transactional()` call: `TypeORMContextLock.begin()` ensures the `DataSource` is initialized, opens a dedicated `QueryRunner`, connects it, and calls `startTransaction()`.
*   **Every CRUD call inside the call tree** resolves its TypeORM `Repository` from that `QueryRunner`'s transactional `EntityManager` (via `TypeORMAdapter`'s internal `getRepository(model, ctx)`), instead of the `DataSource`'s normal pooled connection.
*   **Successful return from the outermost call** triggers exactly one `commitTransaction()`, then releases the `QueryRunner` back to the pool.
*   **Any error, at any nesting depth,** triggers exactly one `rollbackTransaction()` for the whole call tree (not one per nesting level), then releases the `QueryRunner`.

> **`maxConcurrentTransactions` has no effect here.** `@decaf-ts/core`'s `AdapterFlags.maxConcurrentTransactions` flag (see its "How to Use" guide) only gates the *default* `ContextLock`'s in-process counting semaphore. `TypeORMContextLock` fully overrides `begin()`/`commit()`/`rollback()` without calling `super.*()`, so that semaphore is never consulted - concurrency between Postgres transactions is governed entirely by the database itself (connection pool size, row/table locks, isolation level), not by this flag. Setting it on a `TypeORMAdapter` is silently ignored.

### Concurrent transactions and Postgres isolation

Two `@transactional()` calls running concurrently each resolve their own `TypeORMContextLock` and therefore their own dedicated `QueryRunner`/connection - they never share a transaction unless one is nested inside the other via the same `Context`. This means ordinary Postgres transaction semantics apply between them (default isolation level: `READ COMMITTED`):

*   Rows written by one transaction are **invisible to other connections until it commits**.
*   A concurrent `UPDATE` (or `DELETE`) targeting the **same row** as an open, uncommitted transaction **blocks** on Postgres's row-level write lock until that transaction commits or rolls back, then proceeds against the now-current data.

```ts
// two concurrent transactions, each via its own @transactional() call
const txA = repoA.updateAndHold(/* ... */); // holds an uncommitted UPDATE open
const txB = repoB.updateAndHold(/* ... */); // blocks until txA commits or rolls back
```

If your application logic depends on this (e.g. expecting to "see" another transaction's writes, or relying on update ordering between concurrent requests), design around Postgres's standard `READ COMMITTED` guarantees rather than assuming any decaf-ts-specific behavior - the decorator does not change or configure isolation levels.

> **Caution when writing your own `@transactional()` methods:** don't pass callbacks or `Promise`s as plain positional method arguments if they're only meant to control test/call timing rather than being domain data - `Adapter.context()`/`Adapter.flags()` capture every trailing positional argument into the `Context`'s flags cache, where an unresolved `Promise` sitting in there can end up awaited before your method itself gets a chance to resolve it. Keep that kind of out-of-band state on an instance field instead.

## Row-level security: binding the request principal

When your database ships the `@decaf-ts/integrations` namespace RLS template, protected-row reads are gated on the Postgres `app.principal_id` session setting. The adapter binds it for you, transaction-locally, through a config-only `sessionBinding` resolver — no subclassing or method overrides:

*   The constructor accepts `TypeORMAdapterOptions`, a TypeORM `DataSourceOptions` extended with an optional `sessionBinding` resolver (`(context?) => TypeORMSessionSettings | undefined`). The `sessionBinding` key is destructured off before the remaining options reach the `DataSource`, so TypeORM never sees it.
*   On every transaction (`@transactional()` or an explicit `ContextLock`), after `BEGIN`, `TypeORMContextLock.begin(context)` asks the adapter to resolve the settings from your binding and — Postgres-only — issues one parameterized `SELECT set_config($1, $2, true)` per resolved setting. The `true` flag scopes each setting to the current transaction: Postgres discards it at commit or rollback, and it never leaks into pooled connections reused by other requests.
*   **Silent by default, deny-by-default on purpose.** With no `sessionBinding` configured, a non-Postgres driver, or a binding that resolves nothing, zero extra statements are issued — a binding that resolves nothing binds nothing. A throwing binding is swallowed with a warning and leaves the settings unbound, so Postgres RLS denies the transaction's protected-row reads.
*   Resolve the subject→principal UUID once, at auth-priming time, on a privileged connection (`resolvePrincipalForSubject` from `@decaf-ts/integrations` — see the integrations RLS guide), and carry the result as `principalId` on the request context. The shipped namespaced binding reads exactly that key.

```ts
import { TypeORMAdapter } from "@decaf-ts/for-typeorm";
import {
  namespaceRlsTypeORMOptions,
  resolvePrincipalForSubject,
} from "@decaf-ts/integrations/namespaces";

// Auth-priming time, on a privileged (service-role) connection:
const principalId = await resolvePrincipalForSubject(privilegedClient, authSubject, tenantId);

// Request time: config-only wiring, no subclassing:
const adapter = new TypeORMAdapter({
  type: "postgres",
  // ... datasource options
  ...namespaceRlsTypeORMOptions(), // binds ctx "principalId" as app.principal_id, transaction-locally
});
```

## Native TypeORM repository and QueryBuilder access

```typescript
import { TypeORMRepository } from "@decaf-ts/for-typeorm"
// Access the underlying TypeORM Repository
const repo: TypeORMRepository<AppUser> = Repository.forModel(AppUser);
const nativeRepo = repo.nativeRepo();

// Or build a TypeORM query using queryBuilder()
const qb = repo.queryBuilder<User>(); // returns a QueryBuilder<User>
const rows = await qb.select("user").where({ name: "Alice" }).getMany();
```

## Decaf Statement with pagination

```ts
import { Operator, Condition, Repository } from "@decaf-ts/core";
const repo: TypeORMRepository<AppUser> = Repository.forModel(AppUser);

// Build a Decaf statement and paginate
const stmt = repo
  .select()
  .where(Condition.attribute<AppUser>("name").eq("Alice"))
  .orderBy("id")
  .paginate(10); // TypeORMPaginator under the hood

const page1 = await stmt.page(1); // User[]
```


## TypeORMDispatch and live updates

Description: Subscribe to TypeORM entity events and notify Decaf observers on CREATE/UPDATE/DELETE. Based on tests/integration/dispatch-subscriber.test.ts and tests/integration/dispatch-delete-id.integration.test.ts.

```ts
import { TypeORMAdapter } from "@decaf-ts/for-typeorm";
import { Repository, Observer } from "@decaf-ts/core";
import { OperationKeys } from "@decaf-ts/db-decorators";
import { DataSourceOptions } from "typeorm";

const options: DataSourceOptions = { /* postgres options */ } as any;
const adapter = new TypeORMAdapter(options);
await adapter.initialize();

// Observe repository changes; the adapter's Dispatch is wired automatically for TypeORM
const repo = Repository.forModel(AppUser);
const received: any[] = [];
const observer: Observer = {
  async refresh(table, operation, ids, payload) {
    received.push({ table, operation, ids, payload });
  },
};
repo.observe(observer);

// After create/update/delete through the repo, the observer is notified
const created = await repo.create(
  new AppUser({ name: "Bob", email: "bob@example.com", profile: { age: 40 } })
);
const deleted = await repo.delete(created.id);
// The DELETE notification carries the real deleted id and entity payload
```

### DELETE event payload contract

When rows are removed through `delete()`/`deleteAll()` (or any TypeORM `remove()`), `TypeORMEventSubscriber.afterRemove()` forwards the real deleted id and entity payload to observers and subscribers:

- **Id:** prefers the primary key from TypeORM's `event.databaseEntity`, then falls back to `event.entityId`, then to the primary key on `event.entity`.
- **Payload:** `event.databaseEntity ?? event.entity ?? {}` — the deleted entity row when available, otherwise the in-memory entity or an empty object.
- **Constructor resolution:** resolves the Decaf model constructor from `event.databaseEntity`, then `event.entity`, then `event.metadata.target`, accepting only constructors that carry Decaf `DBKeys.ID` metadata.
- **Bulk deletes:** `deleteAll()` removes the loaded entities together and TypeORM emits one remove event per deleted entity, so observers receive one DELETE event per deleted id — each with its own real id and payload, never a single echoed array id.
- **Junction tables:** TypeORM junction-table `RemoveEvent`s (target not a Decaf model constructor, or no model entity to resolve) are ignored without calling the handler or throwing. `afterInsert()` likewise ignores junction insert events that have no `event.entity`.

## Event subscriber internals

`TypeORMEventSubscriber` is an internal `EntitySubscriberInterface` registered by `TypeORMDispatch`. It is **not** exported from `@decaf-ts/for-typeorm`, so share it from source only if you are extending the package. Applications should use `repository.observe(observer)` or `adapter.observe(observer)`; the dispatch attaches the subscriber to the adapter's TypeORM `DataSource` automatically.

## translateOperators and SQLOperator

Description: Translate Decaf operators to TypeORM SQL operators; useful when building custom WHERE clauses. Based on src/query/translate.ts and query/constants.

```ts
import { translateOperators } from "@decaf-ts/for-typeorm";
import { Operator, GroupOperator } from "@decaf-ts/core";

const eq = translateOperators(Operator.EQUAL);      // "="
const ne = translateOperators(Operator.DIFFERENT);  // "<>"
const and = translateOperators(GroupOperator.AND);  // "AND"
```

## convertJsRegexToPostgres

Description: Convert a JS RegExp or string form to a PostgreSQL POSIX pattern string for use with ~ / ~*.

```ts
import { convertJsRegexToPostgres } from "@decaf-ts/for-typeorm";

convertJsRegexToPostgres(/foo.*/i); // "foo.*"
convertJsRegexToPostgres("/bar.+/g"); // "bar.+"
```

## splitEagerRelations

Description: Compute eager vs. non-eager relations for a Model class based on relation decorators. Mirrors behavior used by the adapter and statement builder.

```ts
import { splitEagerRelations } from "@decaf-ts/for-typeorm";

const { relations, nonEager } = splitEagerRelations(AppUser);
// relations might include ["posts", "profile", "posts.tags"] depending on your decorators
```

## Sequences (TypeORMSequence)

Description: Work with PostgreSQL sequences through the adapter. Based on tests/integration/sequences.test.ts.

```ts
import { TypeORMSequence } from "@decaf-ts/for-typeorm";

const seq = new TypeORMSequence({ name: "user_id_seq", type: "Number", startWith: 1, incrementBy: 1 }, adapter);
const nextValue = await seq.next();
const batch = await seq.range(5); // e.g., [2,3,4,5,6]
```

## Index generation (generateIndexes)

Description: Generate SQL statements to create indexes defined via decorators. Use adapter.raw to execute them. Based on adapter.index() and indexes/generator.

```ts
import { generateIndexes, TypeORMAdapter } from "@decaf-ts/for-typeorm";

const stmts = generateIndexes([AppUser, Post]); // returns TypeORMQuery[] with raw SQL and values
for (const st of stmts) {
  await adapter.raw(st);
}
```


## Decorator mapping: decaf-ts decorators ➜ TypeORM

The TypeORM adapter wires Decaf decorators into TypeORM metadata automatically on import. The following table summarizes the mapping observed in the adapter code and tests (including the vanilla TypeORM comparison tests):

| Decaf decorator | TypeORM counterpart                                                                                                                | Notes |
|---|------------------------------------------------------------------------------------------------------------------------------------|---|
| @model() + @table(name?) | @Entity({ name })                                                                                                                  | Decaf models are entities; when no name is provided, TypeORM uses the class/table naming strategy. |
| @pk({ type, generated? }) | @PrimaryGeneratedColumn() or @PrimaryColumn()                                                                                      | Generated numeric/bigint keys map to PrimaryGeneratedColumn; otherwise PrimaryColumn with the given type. |
| @column(name?) | @Column({ name })                                                                                                                  | Additional type/length/precision options flow through from the Decaf type metadata. |
| @date(format?) | @Column({ type })                                                                                                                  | Persists a date property as a column typed from the decaf format: date-only (e.g. `yyyy-MM-dd`) => SQL `date`; a format with time tokens (or no format, using the default `dd-MM-yyyy HH:mm:ss:S`) => timestamp. Merges with `@column()` into one column; an explicit `@type(...)` still overrides. |
| @unique() | @Column({ unique: true })                                                                                                          | Marks the column as unique. |
| @required() | @Column({ nullable: false })                                                                                                       | Forces NOT NULL at the column level. |
| (no @required()) | @Column({nullable: true})                                                                                   | Column nullability follows TypeORM defaults unless overridden by other constraints/validators. |
| @version() | @VersionColumn()                                                                                                                   | Optimistic locking/version field. |
| @createdAt() | @CreateDateColumn()                                                                                                                | Auto-managed creation timestamp. |
| @updatedAt() | @UpdateDateColumn()                                                                                                                | Auto-managed update timestamp. |
| @oneToOne(() => Clazz, cascade, populate, joinColumnOpts?, fkName?) | @OneToOne(() => Clazz, { cascade, onDelete, onUpdate, eager, nullable: true }) + @JoinColumn({ foreignKeyConstraintName: fkName? }) | populate => eager; Cascade.DELETE/UPDATE map to CASCADE, else DEFAULT. Owning side uses JoinColumn. |
| @manyToOne(() => Clazz, cascade, populate, joinOpts?, fkName?) | @ManyToOne(() => Clazz, { cascade, onDelete, onUpdate, eager, nullable: true })                                                    | Owning side; FK constraint name may be set via metadata.name; JoinColumn is not explicitly added by the adapter (TypeORM will create the FK). |
| @oneToMany(() => Clazz, cascade, populate, joinOpts?) | @OneToMany(() => Clazz, inversePropertyResolver, { cascade, onDelete, onUpdate, eager, nullable: true })                           | Inverse side of many-to-one; no JoinColumn/JoinTable applied. |
| @manyToMany(() => Clazz, cascade, populate, joinTableOpts?) | @ManyToMany(() => Clazz, { cascade, onDelete, onUpdate, eager, nullable: true }) + @JoinTable(joinTableOpts?)                      | Owning side applies JoinTable. |
| @index(directionsOrName?, compositionsOrName?) | @Index()                                                                                                                           | Single or composite indexes are registered; when compositions are present, Index([prop, ...compositions]). |


### Date columns (`@date`)

`@date(format?)` (from `@decaf-ts/decorator-validation`) is wired into TypeORM metadata through the same decorator-registration path as the other column decorators, so a `@date` property is persisted as a real column even without `@column()`. The SQL column type follows the decaf format family:

- a **date-only** format (for example `yyyy-MM-dd`) maps to SQL `date`;
- any **time token** (`H`/`h` hours, `m`/`s` minutes/seconds, `S` milliseconds) maps to a datetime/timestamp column (TypeORM design type `Date`, i.e. `timestamp without time zone` on Postgres);
- `@date()` with **no format** uses decaf's default `dd-MM-yyyy HH:mm:ss:S`, which carries time tokens and therefore maps to a timestamp.

An explicit `@type(...)` still overrides the format-derived type; write it below `@column()` so it applies first and becomes the effective accepted type (as on `recordedOn` below). `@date()` and `@column()` register through `aggregateOrNewColumn`, so `@date() + @column()` produces exactly one column; `@transient()` suppresses the column and `@readonly()` marks it as not updated after insert, exactly as on a plain column.

```ts
import { Model, date, model, type } from "@decaf-ts/decorator-validation";
import { column, pk, table } from "@decaf-ts/core";
import { uses } from "@decaf-ts/decoration";
import { TypeORMFlavour } from "@decaf-ts/for-typeorm";

@uses(TypeORMFlavour)
@table("event")
@model()
class Event extends Model {
  @pk({ type: "Number" })
  id!: number;

  // date-only format -> SQL `date`
  @date("yyyy-MM-dd")
  day!: Date;

  // time-bearing format -> timestamp; `@date() + @column()` is one column
  @date("dd-MM-yyyy HH:mm:ss:S")
  @column()
  occurredAt!: Date;

  // explicit @type("date") overrides the format-derived type
  @date("dd-MM-yyyy HH:mm:ss:S")
  @column()
  @type("date")
  recordedOn!: Date;
}
```

`@createdAt()` / `@updatedAt()` are unaffected: their timestamp chapter uses a time-bearing format, so they remain timestamp columns and keep auto-populating on insert and auto-updating on update.


## Migration lifecycle (Nano + TypeORM)

The migration suites now exercise live CouchDB (via NanoAdapter) and Postgres (via TypeORMAdapter) in the same flow. Each run boots a dedicated `RamAdapter` task engine (alias such as `decaf-cli-task-engine`) that stays out of the migrating set so lease metadata never collides with schema changes. The flow always includes a schema change that adds a required column/property plus data backfill before moving to the next version, and `MigrationService` filters decorated migrations whose normalized versions lie strictly above `currentVersion` but below or equal to the `targetVersion` supplied via `toVersion`/CLI `--to`.

`retrieveLastVersion` executes before building the plan, and `setCurrentVersion` records the head after each completed version (after every `CompositeTask` when `taskMode` is enabled, once at the end in inline mode) so rerunning the CLI resumes from the last fully applied hop. Failed versions leave the recorded version unchanged, allowing `MigrationService.retry(taskId)` to reset the failed `TaskModel` to `PENDING`, clear `error`/lease metadata, and queue the same version again.

`for-typeorm` tests must:

- Combine `NanoAdapter` + `TypeORMAdapter` in `MigrationService.migrateAdapters`, letting the framework inspect both adapters' `@migration` metadata.
- Always include a schema change (add a required column/property) plus the matching data backfill before the next version runs.
- Keep `NanoAdapter` steps separate; multi-adapter task runs exclude generic migrations by default, while `includeGenericInTaskMode: true` explicitly includes them.
- Provide flavour-specific handlers so every adapter persists its current version independently.

```ts
const migrationService = await MigrationService.migrateAdapters(
  [nanoAdapter, typeormAdapter],
  {
    toVersion: "1.2.0",
    flavours: ["nano", "type-orm"],
    taskMode: true,
    taskService,
    handlers: {
      nano: nanoVersionHandler,
      "type-orm": typeormVersionHandler,
    },
  }
);

await migrationService.track();
```

Each `@migration` class targets a single semver reference. For TypeORM you typically use `adapter.raw()` to change schema and repository helpers to backfill data:

```ts
@migration("1.2.0-add-profileName", {
  precedence: "1.2.0",
  flavour: "type-orm",
})
export class AddProfileNameMigration implements Migration<DataSource, TypeORMAdapter> {
  async up(_, adapter) {
    await adapter.raw({
      sql: `ALTER TABLE app_user ADD COLUMN profile_name TEXT NOT NULL DEFAULT ''`,
    });
    const repo = Repository.forModel(AppUser);
    const users = await repo.select().execute();
    await Promise.all(
      users.map((user) => repo.update({ ...user, profileName: "Unnamed" }))
    );
  }
}
```

`MigrationService` starts by calling the flavour-specific `retrieveLastVersion` handler so it knows which version already lives in the database, then filters decorated migrations whose normalized versions lie between `currentVersion` and `targetVersion`. `setCurrentVersion` is invoked after each completed version—once at the end of inline runs, immediately after every tracked `CompositeTask` in `taskMode`—so the recorded version always equals the last fully applied hop. Failed versions leave the version unchanged, so rerunning the CLI or calling `MigrationService.retry(taskId)` (it resets the `TaskModel` to `PENDING`, clears `error`/lease metadata, and resubmits the work) will replay only the pending version before moving forward.

Control ordering with `@migration`:

- `reference`: the canonical semver/label used in logs and dependency hints.
- `precedence`: point to another migration (constructor or token) to resolve ties when two migrations share version/flavour.
- `flavour`: restrict the migration to a specific adapter flavour (`"type-orm"`, `"nano"`, ...).
- `rules`: async predicates that can skip migration execution without failing the whole plan.

Keep the TaskEngine on a dedicated `RamAdapter` alias that never overlaps migrating adapters so leases and task logs stay isolated.

`MigrationRule`s are especially useful if a migration should only run once another table exists or if a previous upgrade left the database in a specific state.

## FAQ / Known Issues

- **Do I import TypeORM decorators?** No. Import `@decaf-ts/for-typeorm` (which runs `TypeORMAdapter.decoration()` and sets the current adapter flavour to `TypeORMFlavour`) and use Decaf decorators (`@model`, `@table`, `@pk`, `@column`, relations, `@date`). The TypeORM decorator overrides in `src/overrides` are internal. This intentional load-time registration is declared in `package.json` `sideEffects` (root and `TypeORMAdapter` ESM/CJS entries).
- **`nativeRepository()` does not exist.** Use `repo.nativeRepo()` for the TypeORM `Repository` and `repo.queryBuilder()` for a `QueryBuilder`.
- **Which adapters are supported?** The decorator mapping targets TypeORM drivers; sequence helpers and regex conversion assume PostgreSQL. MySQL/SQLite support is limited to what TypeORM supports for CRUD.
- **Why is `TypeORMEventSubscriber` not importable?** It is an internal subscriber; use `repo.observe(observer)` or `adapter.observe(observer)` and let `TypeORMDispatch` wire the subscriber.
- **Do relation cascade options accept `Cascade.SET_NULL`?** No. Core's `Cascade` enum only has `CASCADE` and `NONE`; use `{ update: Cascade.CASCADE, delete: Cascade.NONE }`.
- **Are transactions supported?** Yes — decorate repository methods with `@transactional()` from `@decaf-ts/core`; `TypeORMContextLock` opens a real Postgres transaction on a dedicated `QueryRunner`.

## Coding Principles
- group similar functionality in folders (analog to namespaces but without any namespace declaration)
- one class per file;
- one interface per file (unless interface is just used as a type);
- group types as other interfaces in a types.ts file per folder;
- group constants or enums in a constants.ts file per folder;
- group decorators in a decorators.ts file per folder;
- always import from the specific file, never from a folder or index file (exceptions for dependencies on other packages);
- prefer the usage of established design patters where applicable:
  - Singleton (can be an anti-pattern. use with care);
  - factory;
  - observer;
  - strategy;
  - builder;
  - etc;

## Release Documentation Hooks
Stay aligned with the automated release pipeline by reviewing [Release Notes](./workdocs/reports/RELEASE_NOTES.md) and [Dependencies](./workdocs/reports/DEPENDENCIES.md) after trying these recipes (updated on 2025-11-26).


### Related

[![Readme Card](https://github-readme-stats.vercel.app/api/pin/?username=decaf-ts&repo=ts-workspace)](https://github.com/decaf-ts/ts-workspace)

### Social

[![LinkedIn](https://img.shields.io/badge/LinkedIn-0077B5?style=for-the-badge&logo=linkedin&logoColor=white)](https://www.linkedin.com/in/decaf-ts/)




#### Languages

![TypeScript](https://img.shields.io/badge/TypeScript-007ACC?style=for-the-badge&logo=typescript&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black)
![NodeJS](https://img.shields.io/badge/Node.js-43853D?style=for-the-badge&logo=node.js&logoColor=white)
![ShellScript](https://img.shields.io/badge/Shell_Script-121011?style=for-the-badge&logo=gnu-bash&logoColor=white)

## Getting help

If you have bug reports, questions or suggestions please [create a new issue](https://github.com/decaf-ts/ts-workspace/issues/new/choose).

## Contributing

I am grateful for any contributions made to this project. Please read [this](./workdocs/tutorials/Contributing.md) to get started.

## Supporting

The first and easiest way you can support it is by [Contributing](./workdocs/tutorials/Contributing.md). Even just finding a typo in the documentation is important.

Financial support is always welcome and helps keep both me and the project alive and healthy.

So if you can, if this project in any way. either by learning something or simply by helping you save precious time, please consider donating.

## License

This project is released under the [Mozilla Public License 2.0](./LICENSE.md).

By developers, for developers...
