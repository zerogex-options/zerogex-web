import 'server-only';

/**
 * Server-only entry point for the monitoring bucket keys.
 *
 * The implementation lives in core/monitoringBucketKeys.ts, which is not
 * server-only so tests/monitoringBucketKeys.test.ts can load it under plain
 * node. This module keeps the `server-only` guard for every app-side importer.
 */
export * from './monitoringBucketKeys.ts';
