import test from 'node:test';
import assert from 'node:assert/strict';
import { selectBuildMode } from '../scripts/buildMode.mjs';

test('only an explicitly flagged staging preview selects the billing test build', () => {
  assert.equal(selectBuildMode({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', VITE_BILLING_TEST_ENABLED: 'true' }), 'billing-test');
  assert.equal(selectBuildMode({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging' }), 'production');
  assert.equal(selectBuildMode({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'other' }), 'production');
  assert.throws(() => selectBuildMode({ VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main', VITE_BILLING_TEST_ENABLED: 'true' }));
  assert.throws(() => selectBuildMode({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'other', VITE_BILLING_TEST_ENABLED: 'true' }));
  assert.throws(() => selectBuildMode({ VITE_BILLING_TEST_ENABLED: 'true' }));
});
