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

test('households and invites are readable only by workspace members and invites are create-only', async () => {
  await seedWorkspace();
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const eveDb = testEnv.authenticatedContext('eve').firestore();

  await assertSucceeds(getDoc(doc(aliceDb, 'households', 'hh-1')));
  await assertFails(getDoc(doc(eveDb, 'households', 'hh-1')));

  // Only members of the workspace can read its invite doc; outsiders cannot read or list
  await assertSucceeds(getDoc(doc(aliceDb, 'invites', 'ALPHA1')));
  await assertFails(getDoc(doc(eveDb, 'invites', 'ALPHA1')));
  await assertFails(getDocs(collection(eveDb, 'invites')));

  // Invites are create-only: neither members nor outsiders may overwrite an existing invite
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'households', 'hh-other'), {
      id: 'hh-other',
      name: 'Eve Home',
      inviteCode: 'EVECODE1234',
      memberUids: ['eve'],
      memberEmails: ['eve@example.com'],
    });
  });
  await assertFails(
    setDoc(doc(eveDb, 'invites', 'ALPHA1'), {
      code: 'ALPHA1',
      householdId: 'hh-other',
      name: 'Hijacked',
    })
  );
  await assertFails(
    updateDoc(doc(aliceDb, 'invites', 'ALPHA1'), {
      name: 'Renamed',
    })
  );
});

test('non-members cannot join households directly and members can only remove themselves', async () => {
  await seedWorkspace();
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const charlieDb = testEnv.authenticatedContext('charlie').firestore();

  // Non-member cannot add themselves directly to a household (must use joinWorkspaceByCode callable)
  await assertFails(
    updateDoc(doc(charlieDb, 'households', 'hh-1'), {
      memberUids: ['alice', 'bob', 'charlie'],
      memberEmails: ['alice@example.com', 'bob@example.com', 'charlie@example.com'],
    })
  );

  // Member cannot kick out another member
  await assertFails(
    updateDoc(doc(bobDb, 'households', 'hh-1'), {
      memberUids: ['bob'],
      memberEmails: ['bob@example.com'],
    })
  );

  // Member cannot add an arbitrary user directly
  await assertFails(
    updateDoc(doc(aliceDb, 'households', 'hh-1'), {
      memberUids: ['alice', 'bob', 'charlie'],
    })
  );

  // Member can rename the workspace without changing memberUids or inviteCode
  await assertSucceeds(
    updateDoc(doc(aliceDb, 'households', 'hh-1'), {
      name: 'Alpha Updated',
    })
  );

  // Member cannot mutate inviteCode directly
  await assertFails(
    updateDoc(doc(aliceDb, 'households', 'hh-1'), {
      inviteCode: 'HIJACKED',
    })
  );

  // Member can remove ONLY themselves from memberUids
  await assertSucceeds(
    updateDoc(doc(bobDb, 'households', 'hh-1'), {
      memberUids: ['alice'],
      memberEmails: ['alice@example.com'],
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

  // Foreign assignee and googleCalendarEventId tampering are blocked
  await assertFails(
    setDoc(doc(aliceDb, 'tasks', 't-foreign-assignee'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      assigneeId: 'eve',
      assignmentStatus: 'pending',
      isPrivate: false,
      title: 'Assigned to outsider',
    })
  );
  await assertFails(
    setDoc(doc(aliceDb, 'tasks', 't-forged-gcal'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      assigneeId: 'alice',
      googleCalendarEventId: 'victim-event-123',
      isPrivate: false,
      title: 'Forged event ID',
    })
  );
  await assertFails(
    setDoc(doc(aliceDb, 'tasks', 't-auto-accept-other'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      assigneeId: 'bob',
      assignmentStatus: 'accepted',
      isPrivate: false,
      title: 'Skip approval',
    })
  );
  await assertSucceeds(
    setDoc(doc(aliceDb, 'tasks', 't-valid-assign-other'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      assigneeId: 'bob',
      assignmentStatus: 'pending',
      googleCalendarEventId: null,
      isPrivate: false,
      title: 'Valid household assignment',
    })
  );
  await assertFails(
    updateDoc(doc(aliceDb, 'tasks', 't-shared'), { assigneeId: 'eve' })
  );
  await assertFails(
    updateDoc(doc(aliceDb, 'tasks', 't-shared'), { googleCalendarEventId: 'spoofed-ev' })
  );

  // Omitting assignmentStatus on cross-member create must fail
  await assertFails(
    setDoc(doc(aliceDb, 'tasks', 't-omit-status'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      assigneeId: 'bob',
      isPrivate: false,
      title: 'Missing status',
    })
  );

  // Task assigned to a departed member remains editable when assigneeId is unchanged (R2)
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'tasks', 't-departed'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      assigneeId: 'former-member',
      isPrivate: false,
      title: 'Old task',
    });
  });
  await assertSucceeds(
    updateDoc(doc(aliceDb, 'tasks', 't-departed'), { title: 'Updated old task' })
  );
  await assertSucceeds(
    updateDoc(doc(aliceDb, 'tasks', 't-departed'), { assigneeId: 'alice' })
  );

  // H2: Non-assignee cannot update a pending task's assignmentStatus to 'accepted'
  await assertFails(
    updateDoc(doc(aliceDb, 'tasks', 't-valid-assign-other'), { assignmentStatus: 'accepted' })
  );
  await assertSucceeds(
    updateDoc(doc(bobDb, 'tasks', 't-valid-assign-other'), { assignmentStatus: 'accepted' })
  );

  // N4: User cannot mutate their own householdId directly on users/{uid} (must use joinWorkspaceByCode)
  await assertFails(
    updateDoc(doc(aliceDb, 'users', 'alice'), { householdId: 'hh-retired' })
  );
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

test('calendarSecrets, oauthStates, and joinRateLimits are completely inaccessible from client SDKs', async () => {
  await seedWorkspace();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'calendarSecrets', 'alice'), {
      uid: 'alice',
      refreshToken: 'secret-token',
    });
    await setDoc(doc(ctx.firestore(), 'oauthStates', 'nonce-1'), {
      uid: 'alice',
      expiresAt: Date.now() + 60_000,
    });
    await setDoc(doc(ctx.firestore(), 'joinRateLimits', 'alice'), {
      attempts: [Date.now()],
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
  await assertFails(getDoc(doc(aliceDb, 'oauthStates', 'nonce-1')));
  await assertFails(setDoc(doc(aliceDb, 'oauthStates', 'nonce-2'), { uid: 'alice' }));
  await assertFails(getDoc(doc(aliceDb, 'joinRateLimits', 'alice')));
  await assertFails(setDoc(doc(aliceDb, 'joinRateLimits', 'alice'), { attempts: [] }));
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
