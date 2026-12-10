import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test, { before, after, beforeEach } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
} from 'firebase/firestore';

const PROJECT_ID = 'bandwidth-tasks-rules-test';
const RULES_PATH = resolve(process.cwd(), 'firestore.rules');

let testEnv;

before(async () => {
  const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  const [host, portStr] = emulatorHost.split(':');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host,
      port: Number(portStr) || 8080,
      rules: readFileSync(RULES_PATH, 'utf8'),
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

async function seedWorkspace() {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'households', 'hh-1'), {
      id: 'hh-1',
      name: 'Alpha Home',
      inviteCode: 'ALPHA1',
      memberUids: ['alice', 'bob'],
      memberEmails: ['alice@example.com', 'bob@example.com'],
    });
    await setDoc(doc(db, 'invites', 'ALPHA1'), {
      code: 'ALPHA1',
      householdId: 'hh-1',
      name: 'Alpha Home',
    });
    await setDoc(doc(db, 'users', 'alice'), {
      uid: 'alice',
      householdId: 'hh-1',
      displayName: 'Alice',
    });
    await setDoc(doc(db, 'users', 'bob'), {
      uid: 'bob',
      householdId: 'hh-1',
      displayName: 'Bob',
    });
    await setDoc(doc(db, 'users', 'eve'), {
      uid: 'eve',
      householdId: 'hh-other',
      displayName: 'Eve',
    });
  });
}

test('unauthenticated requests are denied across collections', async () => {
  await seedWorkspace();
  const anonDb = testEnv.unauthenticatedContext().firestore();

  await assertFails(getDoc(doc(anonDb, 'households', 'hh-1')));
  await assertFails(getDoc(doc(anonDb, 'invites', 'ALPHA1')));
  await assertFails(getDoc(doc(anonDb, 'users', 'alice')));
  await assertFails(getDoc(doc(anonDb, 'calendarSecrets', 'alice')));
});

test('households are readable only by members and invites cannot be listed', async () => {
  await seedWorkspace();
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const eveDb = testEnv.authenticatedContext('eve').firestore();

  await assertSucceeds(getDoc(doc(aliceDb, 'households', 'hh-1')));
  await assertFails(getDoc(doc(eveDb, 'households', 'hh-1')));

  // Exact invite get works for signed-in user; collection list is forbidden
  await assertSucceeds(getDoc(doc(eveDb, 'invites', 'ALPHA1')));
  await assertFails(getDocs(collection(eveDb, 'invites')));
});

test('invite join allows up to 5 members and blocks 6th member or field tampering', async () => {
  await seedWorkspace();
  const charlieDb = testEnv.authenticatedContext('charlie').firestore();

  // Tampering with household name during join must fail
  await assertFails(
    updateDoc(doc(charlieDb, 'households', 'hh-1'), {
      name: 'Hijacked',
      memberUids: ['alice', 'bob', 'charlie'],
      memberEmails: ['alice@example.com', 'bob@example.com', 'charlie@example.com'],
    })
  );

  // Valid join with matching invite code succeeds
  await assertSucceeds(
    updateDoc(doc(charlieDb, 'households', 'hh-1'), {
      memberUids: ['alice', 'bob', 'charlie'],
      memberEmails: ['alice@example.com', 'bob@example.com', 'charlie@example.com'],
    })
  );

  // Seed a full 5-member household and verify 6th user is blocked
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'households', 'hh-full'), {
      id: 'hh-full',
      name: 'Full Team',
      inviteCode: 'FULL05',
      memberUids: ['u1', 'u2', 'u3', 'u4', 'u5'],
      memberEmails: ['1@x.com', '2@x.com', '3@x.com', '4@x.com', '5@x.com'],
    });
    await setDoc(doc(db, 'invites', 'FULL05'), {
      code: 'FULL05',
      householdId: 'hh-full',
      name: 'Full Team',
    });
  });

  const u6Db = testEnv.authenticatedContext('u6').firestore();
  await assertFails(
    updateDoc(doc(u6Db, 'households', 'hh-full'), {
      memberUids: ['u1', 'u2', 'u3', 'u4', 'u5', 'u6'],
      memberEmails: ['1@x.com', '2@x.com', '3@x.com', '4@x.com', '5@x.com', '6@x.com'],
    })
  );
});

test('tasks enforce private owner-only isolation, assignee access, and immutable ownerId/householdId', async () => {
  await seedWorkspace();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'tasks', 't-shared'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      assigneeId: 'alice',
      isPrivate: false,
      title: 'Shared groceries',
    });
    await setDoc(doc(db, 'tasks', 't-private'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      assigneeId: 'alice',
      isPrivate: true,
      title: 'Private journal',
    });
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const eveDb = testEnv.authenticatedContext('eve').firestore();

  // Shared task: member bob can read & update; outsider eve cannot
  await assertSucceeds(getDoc(doc(bobDb, 'tasks', 't-shared')));
  await assertSucceeds(updateDoc(doc(bobDb, 'tasks', 't-shared'), { title: 'Updated groceries' }));
  await assertFails(getDoc(doc(eveDb, 'tasks', 't-shared')));

  // Private task: owner alice can read; household member bob cannot read/update/delete
  await assertSucceeds(getDoc(doc(aliceDb, 'tasks', 't-private')));
  await assertFails(getDoc(doc(bobDb, 'tasks', 't-private')));
  await assertFails(updateDoc(doc(bobDb, 'tasks', 't-private'), { title: 'Sneak edit' }));
  await assertFails(deleteDoc(doc(bobDb, 'tasks', 't-private')));

  // Immutability: even owner cannot mutate householdId or ownerId on update
  await assertFails(updateDoc(doc(aliceDb, 'tasks', 't-shared'), { householdId: 'hh-other' }));
  await assertFails(updateDoc(doc(aliceDb, 'tasks', 't-shared'), { ownerId: 'bob' }));
});

test('lists and notes enforce private isolation and immutable ownership', async () => {
  await seedWorkspace();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'lists', 'l-priv'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      isPrivate: true,
      name: 'Alice Private',
    });
    await setDoc(doc(db, 'notes', 'n-priv'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      isPrivate: true,
      title: 'Secret Note',
    });
    await setDoc(doc(db, 'notes', 'n-shared'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      isPrivate: false,
      title: 'Shared Note',
    });
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();

  await assertSucceeds(getDoc(doc(aliceDb, 'lists', 'l-priv')));
  await assertFails(getDoc(doc(bobDb, 'lists', 'l-priv')));

  await assertSucceeds(getDoc(doc(aliceDb, 'notes', 'n-priv')));
  await assertFails(getDoc(doc(bobDb, 'notes', 'n-priv')));
  await assertSucceeds(getDoc(doc(bobDb, 'notes', 'n-shared')));
  await assertFails(updateDoc(doc(bobDb, 'notes', 'n-shared'), { ownerId: 'bob' }));
});

test('dailyOverrides and calendarEvents are strictly personal and cannot be hijacked', async () => {
  await seedWorkspace();
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();

  await assertSucceeds(
    setDoc(doc(aliceDb, 'dailyOverrides', 'alice_2026-05-12'), {
      uid: 'alice',
      date: '2026-05-12',
      capacityMultiplier: 0.7,
    })
  );
  await assertSucceeds(
    setDoc(doc(aliceDb, 'calendarEvents', 'alice_ev1'), {
      uid: 'alice',
      date: '2026-05-12',
      title: 'Doctor',
    })
  );

  // Same-household member bob cannot read, overwrite, or delete alice's personal bandwidth data
  await assertFails(getDoc(doc(bobDb, 'dailyOverrides', 'alice_2026-05-12')));
  await assertFails(
    updateDoc(doc(bobDb, 'dailyOverrides', 'alice_2026-05-12'), { uid: 'bob' })
  );
  await assertFails(getDoc(doc(bobDb, 'calendarEvents', 'alice_ev1')));
  await assertFails(deleteDoc(doc(bobDb, 'calendarEvents', 'alice_ev1')));

  // Alice cannot create a doc with someone else's uid
  await assertFails(
    setDoc(doc(aliceDb, 'dailyOverrides', 'spoof'), {
      uid: 'bob',
      date: '2026-05-12',
      capacityMultiplier: 0.5,
    })
  );
});

test('calendarSecrets is completely inaccessible from client SDKs', async () => {
  await seedWorkspace();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'calendarSecrets', 'alice'), {
      uid: 'alice',
      refreshToken: 'secret-token',
    });
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  await assertFails(getDoc(doc(aliceDb, 'calendarSecrets', 'alice')));
  await assertFails(
    setDoc(doc(aliceDb, 'calendarSecrets', 'alice'), {
      uid: 'alice',
      refreshToken: 'overwrite',
    })
  );
});

test('account deletion rules allow self user delete and solo household delete only', async () => {
  await seedWorkspace();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'households', 'hh-solo'), {
      id: 'hh-solo',
      name: 'Solo Home',
      inviteCode: 'SOLO01',
      memberUids: ['eve'],
      memberEmails: ['eve@example.com'],
    });
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const eveDb = testEnv.authenticatedContext('eve').firestore();

  // Shared 2-member household cannot be deleted directly by a member
  await assertFails(deleteDoc(doc(aliceDb, 'households', 'hh-1')));
  // Alice cannot delete Bob's user profile
  await assertFails(deleteDoc(doc(aliceDb, 'users', 'bob')));

  // Solo household and own user profile can be deleted by self
  await assertSucceeds(deleteDoc(doc(eveDb, 'households', 'hh-solo')));
  await assertSucceeds(deleteDoc(doc(eveDb, 'users', 'eve')));
});
