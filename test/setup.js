import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { default: fakeIDB } = require('fake-indexeddb');
globalThis.indexedDB = fakeIDB;
globalThis.IDBKeyRange = require('fake-indexeddb/lib/FDBKeyRange');
