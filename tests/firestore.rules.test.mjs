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
  deleteField,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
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
  await assertFails(getDoc(doc(anonDb, 'noteLists', 'nl-1')));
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

test('account deletion rules block client user delete and allow solo household delete only (N14)', async () => {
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

  // Solo household can still be deleted by self, but users/{uid} delete is server-only (N14)
  await assertSucceeds(deleteDoc(doc(eveDb, 'households', 'hh-solo')));
  await assertFails(deleteDoc(doc(eveDb, 'users', 'eve')));
});

test('users/{uid} create enforces own household membership or null householdId (N14)', async () => {
  await seedWorkspace();
  const charlieDb = testEnv.authenticatedContext('charlie').firestore();
  const daveDb = testEnv.authenticatedContext('dave').firestore();

  // Foreign householdId on create is denied
  await assertFails(
    setDoc(doc(charlieDb, 'users', 'charlie'), {
      uid: 'charlie',
      householdId: 'hh-1',
      displayName: 'Charlie',
    })
  );

  // Creating own profile with householdId: null succeeds
  await assertSucceeds(
    setDoc(doc(charlieDb, 'users', 'charlie'), {
      uid: 'charlie',
      householdId: null,
      displayName: 'Charlie',
    })
  );

  // Creating own household first, then profile referencing that household succeeds
  await assertSucceeds(
    setDoc(doc(daveDb, 'households', 'hh-dave'), {
      id: 'hh-dave',
      name: 'Dave Home',
      inviteCode: 'DAVECODE123',
      memberUids: ['dave'],
      memberEmails: ['dave@example.com'],
    })
  );
  await assertSucceeds(
    setDoc(doc(daveDb, 'users', 'dave'), {
      uid: 'dave',
      householdId: 'hh-dave',
      displayName: 'Dave',
    })
  );
});

test('tasks assignmentStatus transitions enforce N12 and N13 invariants', async () => {
  await seedWorkspace();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'tasks', 't-pending-bob'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      assigneeId: 'bob',
      assignmentStatus: 'pending',
      status: 'todo',
      isPrivate: false,
      title: 'Pending for Bob',
    });
    await setDoc(doc(db, 'tasks', 't-legacy'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      assigneeId: 'bob',
      status: 'todo',
      isPrivate: false,
      title: 'Legacy task without assignmentStatus',
    });
    await setDoc(doc(db, 'tasks', 't-accepted-bob'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      assigneeId: 'bob',
      assignmentStatus: 'accepted',
      status: 'todo',
      isPrivate: false,
      title: 'Accepted by Bob',
    });
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();

  // N12: Owner completing a pending task assigned to Bob without changing assignmentStatus succeeds
  await assertSucceeds(
    updateDoc(doc(aliceDb, 'tasks', 't-pending-bob'), { status: 'done' })
  );

  // N13: Non-assignee attempting deleteField() on assignmentStatus fails
  await assertFails(
    updateDoc(doc(aliceDb, 'tasks', 't-pending-bob'), { assignmentStatus: deleteField() })
  );

  // N13: Non-assignee editing title on a legacy task with missing assignmentStatus succeeds
  await assertSucceeds(
    updateDoc(doc(aliceDb, 'tasks', 't-legacy'), { title: 'Updated legacy title' })
  );

  // N13: Non-assignee trying to decline fails
  await assertFails(
    updateDoc(doc(aliceDb, 'tasks', 't-pending-bob'), {
      assignmentStatus: 'declined',
      assigneeId: 'alice',
    })
  );

  // N13: Assignee declining a pending task (pending -> declined, returning assigneeId to owner) succeeds
  await assertSucceeds(
    updateDoc(doc(bobDb, 'tasks', 't-pending-bob'), {
      assignmentStatus: 'declined',
      assigneeId: 'alice',
    })
  );

  // N13: Owner reassigning a declined task (declined -> pending with assigneeId change) succeeds
  await assertSucceeds(
    updateDoc(doc(aliceDb, 'tasks', 't-pending-bob'), {
      assignmentStatus: 'pending',
      assigneeId: 'bob',
    })
  );

  // N13: Flipping accepted -> pending without changing assigneeId fails
  await assertFails(
    updateDoc(doc(aliceDb, 'tasks', 't-accepted-bob'), {
      assignmentStatus: 'pending',
    })
  );
});

test('tasks queries require workspace membership and departed members lose all access (N3)', async () => {
  await seedWorkspace();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'tasks', 't-bob-assigned'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      assigneeId: 'bob',
      assignmentStatus: 'accepted',
      isPrivate: false,
      title: 'Assigned to Bob',
    });
    await setDoc(doc(db, 'tasks', 't-bob-owned'), {
      householdId: 'hh-1',
      ownerId: 'bob',
      assigneeId: 'bob',
      isPrivate: true,
      title: 'Owned by Bob',
    });
    await setDoc(doc(db, 'tasks', 't-alice-owned'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      assigneeId: 'alice',
      isPrivate: true,
      title: 'Owned by Alice',
    });
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();

  // Active members can run workspace-scoped ownerId and assigneeId listener queries
  await assertSucceeds(
    getDocs(
      query(
        collection(bobDb, 'tasks'),
        where('householdId', '==', 'hh-1'),
        where('assigneeId', '==', 'bob')
      )
    )
  );
  await assertSucceeds(
    getDocs(
      query(
        collection(aliceDb, 'tasks'),
        where('householdId', '==', 'hh-1'),
        where('ownerId', '==', 'alice')
      )
    )
  );

  // Bob departs hh-1 (removes himself from memberUids)
  await assertSucceeds(
    updateDoc(doc(bobDb, 'households', 'hh-1'), {
      memberUids: ['alice'],
      memberEmails: ['alice@example.com'],
    })
  );

  // Departed member Bob is denied single-doc read/update/delete even when assigneeId or ownerId == 'bob'
  await assertFails(getDoc(doc(bobDb, 'tasks', 't-bob-assigned')));
  await assertFails(updateDoc(doc(bobDb, 'tasks', 't-bob-assigned'), { title: 'Stale edit' }));
  await assertFails(deleteDoc(doc(bobDb, 'tasks', 't-bob-assigned')));

  await assertFails(getDoc(doc(bobDb, 'tasks', 't-bob-owned')));
  await assertFails(updateDoc(doc(bobDb, 'tasks', 't-bob-owned'), { title: 'Stale owned edit' }));
  await assertFails(deleteDoc(doc(bobDb, 'tasks', 't-bob-owned')));

  // Departed member Bob is also denied listener queries on tasks in hh-1
  await assertFails(
    getDocs(
      query(
        collection(bobDb, 'tasks'),
        where('householdId', '==', 'hh-1'),
        where('assigneeId', '==', 'bob')
      )
    )
  );
  await assertFails(
    getDocs(
      query(
        collection(bobDb, 'tasks'),
        where('householdId', '==', 'hh-1'),
        where('ownerId', '==', 'bob')
      )
    )
  );
});

test('noteLists enforce workspace membership, private isolation, privacy-escalation guard, immutability, and schema validation', async () => {
  await seedWorkspace();
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const eveDb = testEnv.authenticatedContext('eve').firestore();

  const baseNoteList = {
    id: 'nl-shared',
    householdId: 'hh-1',
    ownerId: 'alice',
    name: 'Recipes',
    description: 'Family favorites',
    icon: 'utensils',
    color: '#2563eb',
    isPrivate: false,
    isFavorite: false,
    order: 0,
    createdAt: '2026-05-12T10:00:00.000Z',
    updatedAt: '2026-05-12T10:00:00.000Z',
  };

  // Owner creates shared and private note lists
  await assertSucceeds(setDoc(doc(aliceDb, 'noteLists', 'nl-shared'), baseNoteList));
  await assertSucceeds(
    setDoc(doc(aliceDb, 'noteLists', 'nl-priv'), {
      ...baseNoteList,
      id: 'nl-priv',
      name: 'Alice Journal',
      isPrivate: true,
      order: 1,
    })
  );

  // Negative create cases: outsider, ownerId spoofing, id mismatch, extraneous field, oversized name
  await assertFails(
    setDoc(doc(eveDb, 'noteLists', 'nl-eve'), {
      ...baseNoteList,
      id: 'nl-eve',
      ownerId: 'eve',
    })
  );
  await assertFails(
    setDoc(doc(aliceDb, 'noteLists', 'nl-spoof-owner'), {
      ...baseNoteList,
      id: 'nl-spoof-owner',
      ownerId: 'bob',
    })
  );
  await assertFails(
    setDoc(doc(aliceDb, 'noteLists', 'nl-id-mismatch'), {
      ...baseNoteList,
      id: 'different-id',
    })
  );
  await assertFails(
    setDoc(doc(aliceDb, 'noteLists', 'nl-extra'), {
      ...baseNoteList,
      id: 'nl-extra',
      extraField: 'not-allowed',
    })
  );
  await assertFails(
    setDoc(doc(aliceDb, 'noteLists', 'nl-huge-name'), {
      ...baseNoteList,
      id: 'nl-huge-name',
      name: 'x'.repeat(121),
    })
  );

  // Statically provable listener queries (matching lists)
  await assertSucceeds(
    getDocs(
      query(
        collection(aliceDb, 'noteLists'),
        where('householdId', '==', 'hh-1'),
        where('isPrivate', '==', false)
      )
    )
  );
  await assertSucceeds(
    getDocs(
      query(
        collection(bobDb, 'noteLists'),
        where('householdId', '==', 'hh-1'),
        where('isPrivate', '==', false)
      )
    )
  );
  await assertFails(
    getDocs(
      query(
        collection(eveDb, 'noteLists'),
        where('householdId', '==', 'hh-1'),
        where('isPrivate', '==', false)
      )
    )
  );
  await assertSucceeds(
    getDocs(query(collection(aliceDb, 'noteLists'), where('ownerId', '==', 'alice')))
  );
  await assertFails(
    getDocs(query(collection(bobDb, 'noteLists'), where('ownerId', '==', 'alice')))
  );

  // Private isolation: Bob cannot read, update, or delete Alice's private note list
  await assertSucceeds(getDoc(doc(aliceDb, 'noteLists', 'nl-priv')));
  await assertFails(getDoc(doc(bobDb, 'noteLists', 'nl-priv')));
  await assertFails(updateDoc(doc(bobDb, 'noteLists', 'nl-priv'), { name: 'Sneak' }));
  await assertFails(deleteDoc(doc(bobDb, 'noteLists', 'nl-priv')));

  // Shared collaboration: Bob can read and update metadata, but cannot flip isPrivate -> true
  await assertSucceeds(getDoc(doc(bobDb, 'noteLists', 'nl-shared')));
  await assertSucceeds(
    updateDoc(doc(bobDb, 'noteLists', 'nl-shared'), {
      name: 'Shared Recipes',
      isFavorite: true,
      updatedAt: '2026-05-12T11:00:00.000Z',
    })
  );
  await assertFails(
    updateDoc(doc(bobDb, 'noteLists', 'nl-shared'), {
      isPrivate: true,
      updatedAt: '2026-05-12T11:05:00.000Z',
    })
  );

  // Owner CAN toggle isPrivate on their own note list
  await assertSucceeds(
    updateDoc(doc(aliceDb, 'noteLists', 'nl-shared'), {
      isPrivate: true,
      updatedAt: '2026-05-12T11:10:00.000Z',
    })
  );
  await assertSucceeds(
    updateDoc(doc(aliceDb, 'noteLists', 'nl-shared'), {
      isPrivate: false,
      updatedAt: '2026-05-12T11:15:00.000Z',
    })
  );

  // Immutability & schema validation on update
  await assertFails(updateDoc(doc(aliceDb, 'noteLists', 'nl-shared'), { householdId: 'hh-other' }));
  await assertFails(updateDoc(doc(aliceDb, 'noteLists', 'nl-shared'), { ownerId: 'bob' }));
  await assertFails(updateDoc(doc(aliceDb, 'noteLists', 'nl-shared'), { id: 'nl-other' }));
  await assertFails(
    updateDoc(doc(aliceDb, 'noteLists', 'nl-shared'), { createdAt: '2020-01-01T00:00:00.000Z' })
  );
  await assertFails(
    updateDoc(doc(aliceDb, 'noteLists', 'nl-shared'), { description: 'd'.repeat(1001) })
  );
  await assertFails(
    updateDoc(doc(aliceDb, 'noteLists', 'nl-shared'), { order: 'not-a-number' })
  );

  // Delete rules: Bob can delete shared, owner can delete private
  await assertSucceeds(deleteDoc(doc(bobDb, 'noteLists', 'nl-shared')));
  await assertSucceeds(deleteDoc(doc(aliceDb, 'noteLists', 'nl-priv')));

  // Departed member loses update/delete access on noteLists
  await assertSucceeds(
    setDoc(doc(bobDb, 'noteLists', 'nl-bob-owned'), {
      ...baseNoteList,
      id: 'nl-bob-owned',
      ownerId: 'bob',
      isPrivate: true,
    })
  );
  await assertSucceeds(
    updateDoc(doc(bobDb, 'households', 'hh-1'), {
      memberUids: ['alice'],
      memberEmails: ['alice@example.com'],
    })
  );
  await assertFails(updateDoc(doc(bobDb, 'noteLists', 'nl-bob-owned'), { name: 'Stale edit' }));
  await assertFails(deleteDoc(doc(bobDb, 'noteLists', 'nl-bob-owned')));
});

test('notes allow optional noteListId (string, null, deleted) and attachment sizeBytes/kind fields', async () => {
  await seedWorkspace();
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();

  await assertSucceeds(
    setDoc(doc(aliceDb, 'notes', 'n-with-folder'), {
      id: 'n-with-folder',
      householdId: 'hh-1',
      ownerId: 'alice',
      isPrivate: false,
      noteListId: 'nl-shared',
      title: 'Pasta Recipe',
      attachments: [
        {
          id: 'att-1',
          name: 'recipe.pdf',
          dataUrl: 'https://example.com/recipe.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 42000,
          kind: 'file',
          addedAt: '2026-05-12T10:00:00.000Z',
        },
      ],
    })
  );

  await assertSucceeds(
    updateDoc(doc(bobDb, 'notes', 'n-with-folder'), {
      noteListId: null,
      attachments: [
        {
          id: 'att-2',
          name: 'photo.jpg',
          dataUrl: 'https://example.com/photo.jpg',
          mimeType: 'image/jpeg',
          sizeBytes: 18500,
          kind: 'image',
          addedAt: '2026-05-12T10:05:00.000Z',
        },
      ],
    })
  );

  await assertSucceeds(
    updateDoc(doc(aliceDb, 'notes', 'n-with-folder'), {
      noteListId: deleteField(),
    })
  );
});

test('briefingDeliveryState and icsSyncRateLimits are completely inaccessible from client SDKs (H1, H3)', async () => {
  await seedWorkspace();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'briefingDeliveryState', 'alice'), {
      lastSentDate: '2026-05-12',
      updatedAt: Date.now(),
    });
    await setDoc(doc(ctx.firestore(), 'icsSyncRateLimits', 'alice'), {
      attempts: [Date.now()],
    });
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const anonDb = testEnv.unauthenticatedContext().firestore();

  // H1: briefingDeliveryState/{uid} client read/write denied
  await assertFails(getDoc(doc(anonDb, 'briefingDeliveryState', 'alice')));
  await assertFails(getDoc(doc(aliceDb, 'briefingDeliveryState', 'alice')));
  await assertFails(
    setDoc(doc(aliceDb, 'briefingDeliveryState', 'alice'), {
      lastSentDate: '2026-05-13',
    })
  );
  await assertFails(
    updateDoc(doc(aliceDb, 'briefingDeliveryState', 'alice'), {
      lastSentDate: '2026-05-13',
    })
  );
  await assertFails(deleteDoc(doc(aliceDb, 'briefingDeliveryState', 'alice')));

  // H3: icsSyncRateLimits/{uid} client read/write denied
  await assertFails(getDoc(doc(anonDb, 'icsSyncRateLimits', 'alice')));
  await assertFails(getDoc(doc(aliceDb, 'icsSyncRateLimits', 'alice')));
  await assertFails(
    setDoc(doc(aliceDb, 'icsSyncRateLimits', 'alice'), {
      attempts: [],
    })
  );
  await assertFails(
    updateDoc(doc(aliceDb, 'icsSyncRateLimits', 'alice'), {
      attempts: [],
    })
  );
  await assertFails(deleteDoc(doc(aliceDb, 'icsSyncRateLimits', 'alice')));
});

test('reassigning an accepted task to another member requires pending status and preserves decline/undo-decline/self-assign (H2)', async () => {
  await seedWorkspace();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'tasks', 't-accepted-alice'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      assigneeId: 'alice',
      assignmentStatus: 'accepted',
      status: 'todo',
      isPrivate: false,
      title: 'Accepted by Alice',
    });
    await setDoc(doc(db, 'tasks', 't-accepted-bob'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      assigneeId: 'bob',
      assignmentStatus: 'accepted',
      status: 'todo',
      isPrivate: false,
      title: 'Accepted by Bob',
    });
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();

  // H2 negative: owner reassigning an 'accepted' task to another member while preserving 'accepted' (implicit or explicit) -> DENIED
  await assertFails(
    updateDoc(doc(aliceDb, 'tasks', 't-accepted-alice'), {
      assigneeId: 'bob',
    })
  );
  await assertFails(
    updateDoc(doc(aliceDb, 'tasks', 't-accepted-alice'), {
      assigneeId: 'bob',
      assignmentStatus: 'accepted',
    })
  );

  // H2 positive: owner reassigning an 'accepted' task to another member with assignmentStatus: 'pending' -> ALLOWED
  await assertSucceeds(
    updateDoc(doc(aliceDb, 'tasks', 't-accepted-alice'), {
      assigneeId: 'bob',
      assignmentStatus: 'pending',
    })
  );

  // H2 positive: assignee declining a task (setting assignmentStatus: 'declined' and returning assigneeId to assigner) -> ALLOWED
  await assertSucceeds(
    updateDoc(doc(bobDb, 'tasks', 't-accepted-alice'), {
      assignmentStatus: 'declined',
      assigneeId: 'alice',
    })
  );

  // H2 positive: Undo-Decline by assignee (setting assignmentStatus: 'pending' when reassigning back) -> ALLOWED
  await assertSucceeds(
    updateDoc(doc(bobDb, 'tasks', 't-accepted-alice'), {
      assignmentStatus: 'pending',
      assigneeId: 'bob',
    })
  );

  // H2 positive: reassigning to self with assignmentStatus unchanged ('accepted') -> ALLOWED
  await assertSucceeds(
    updateDoc(doc(aliceDb, 'tasks', 't-accepted-bob'), {
      assigneeId: 'alice',
    })
  );

  // H2 additional coverage: legacy doc with no assignmentStatus, unassigning to null, and third-member edits
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'households', 'hh-1'), {
      name: 'Test Home',
      inviteCode: 'TESTCODE12',
      memberUids: ['alice', 'bob', 'carol'],
      memberEmails: ['alice@example.com', 'bob@example.com', 'carol@example.com'],
    });
    await setDoc(doc(db, 'tasks', 't-legacy-no-status'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      assigneeId: 'alice',
      status: 'todo',
      isPrivate: false,
      title: 'Legacy No Status',
    });
  });

  const carolDb = testEnv.authenticatedContext('carol').firestore();

  // Reassigning a legacy doc (missing assignmentStatus) to another member without setting 'pending' -> DENIED
  await assertFails(
    updateDoc(doc(aliceDb, 'tasks', 't-legacy-no-status'), {
      assigneeId: 'bob',
    })
  );
  // Reassigning legacy doc with explicit 'pending' -> ALLOWED
  await assertSucceeds(
    updateDoc(doc(aliceDb, 'tasks', 't-legacy-no-status'), {
      assigneeId: 'bob',
      assignmentStatus: 'pending',
    })
  );

  // Unassigning an accepted task to null -> ALLOWED
  await assertSucceeds(
    updateDoc(doc(aliceDb, 'tasks', 't-accepted-bob'), {
      assigneeId: null,
    })
  );

  // Third member editing title of a shared accepted task -> ALLOWED; reassigning to bob without pending -> DENIED
  await assertSucceeds(
    updateDoc(doc(carolDb, 'tasks', 't-accepted-bob'), {
      title: 'Edited by Carol',
    })
  );
  await assertFails(
    updateDoc(doc(carolDb, 'tasks', 't-accepted-bob'), {
      assigneeId: 'bob',
    })
  );
});

test('tasks and notes enforce updatedByUid anti-impersonation on create and update (M1)', async () => {
  await seedWorkspace();
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();

  // Task create: spoofing another UID is denied; own UID, null, or omitted is allowed
  await assertFails(
    setDoc(doc(aliceDb, 'tasks', 't-spoof-create'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      assigneeId: 'alice',
      isPrivate: false,
      title: 'Spoofed task create',
      updatedByUid: 'bob',
    })
  );
  await assertSucceeds(
    setDoc(doc(aliceDb, 'tasks', 't-own-uid'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      assigneeId: 'alice',
      isPrivate: false,
      title: 'Own UID task',
      updatedByUid: 'alice',
    })
  );
  await assertSucceeds(
    setDoc(doc(aliceDb, 'tasks', 't-null-uid'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      assigneeId: 'alice',
      isPrivate: false,
      title: 'Null UID task',
      updatedByUid: null,
    })
  );

  // Task update: Bob cannot spoof Alice's UID, clear updatedByUid, or bump updatedAt while leaving Alice's updatedByUid
  await assertFails(
    updateDoc(doc(bobDb, 'tasks', 't-null-uid'), {
      title: 'Spoofed by Bob',
      updatedByUid: 'alice',
    })
  );
  await assertFails(
    updateDoc(doc(bobDb, 'tasks', 't-own-uid'), {
      title: 'Cleared by Bob',
      updatedByUid: null,
    })
  );
  await assertFails(
    updateDoc(doc(bobDb, 'tasks', 't-own-uid'), {
      title: 'Deleted by Bob',
      updatedByUid: deleteField(),
    })
  );
  await assertFails(
    updateDoc(doc(bobDb, 'tasks', 't-own-uid'), {
      title: 'Impersonated via stale updatedByUid',
      updatedAt: '2026-05-12T12:00:00.000Z',
    })
  );
  // Updating a non-updatedAt field without touching updatedByUid preserves compatibility
  await assertSucceeds(
    updateDoc(doc(bobDb, 'tasks', 't-own-uid'), {
      title: 'Updated without touching updatedByUid or updatedAt',
    })
  );
  // Updating updatedAt while stamping own UID succeeds
  await assertSucceeds(
    updateDoc(doc(bobDb, 'tasks', 't-own-uid'), {
      title: 'Updated with own UID',
      updatedAt: '2026-05-12T12:05:00.000Z',
      updatedByUid: 'bob',
    })
  );

  // Note create: spoofing another UID is denied; own UID is allowed
  await assertFails(
    setDoc(doc(aliceDb, 'notes', 'n-spoof-create'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      isPrivate: false,
      title: 'Spoofed note create',
      updatedByUid: 'bob',
    })
  );
  await assertSucceeds(
    setDoc(doc(aliceDb, 'notes', 'n-own-uid'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      isPrivate: false,
      title: 'Own UID note',
      updatedByUid: 'alice',
    })
  );

  // Note update: spoofing another UID, clearing updatedByUid, or bumping updatedAt without own UID is denied
  await assertFails(
    updateDoc(doc(bobDb, 'notes', 'n-own-uid'), {
      title: 'Spoofed note update',
      updatedByUid: 'eve',
    })
  );
  await assertFails(
    updateDoc(doc(bobDb, 'notes', 'n-own-uid'), {
      title: 'Cleared note update',
      updatedByUid: null,
    })
  );
  await assertFails(
    updateDoc(doc(bobDb, 'notes', 'n-own-uid'), {
      title: 'Impersonated note via stale updatedByUid',
      updatedAt: '2026-05-12T12:00:00.000Z',
    })
  );
  await assertSucceeds(
    updateDoc(doc(bobDb, 'notes', 'n-own-uid'), {
      title: 'Updated note without changing updatedByUid or updatedAt',
    })
  );
  await assertSucceeds(
    updateDoc(doc(bobDb, 'notes', 'n-own-uid'), {
      title: 'Updated note with own UID',
      updatedAt: '2026-05-12T12:05:00.000Z',
      updatedByUid: 'bob',
    })
  );
});

test('tasks and notes enforce bounded array lengths on create and update (M1)', async () => {
  await seedWorkspace();
  const aliceDb = testEnv.authenticatedContext('alice').firestore();

  const makeItems = (count) => Array.from({ length: count }, (_, i) => `item-${i}`);

  // Task create: valid boundary sizes succeed
  await assertSucceeds(
    setDoc(doc(aliceDb, 'tasks', 't-bounds-ok'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      assigneeId: 'alice',
      isPrivate: false,
      title: 'Bounded task',
      watcherUids: makeItems(10),
      sharedAssigneeIds: makeItems(10),
      reminders: makeItems(25),
      subtasks: makeItems(100),
      tagIds: makeItems(30),
      attachments: makeItems(20),
    })
  );

  // Task create: exceeding caps or type juggling denied
  await assertFails(
    setDoc(doc(aliceDb, 'tasks', 't-watchers-over'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      isPrivate: false,
      title: 'Too many watchers',
      watcherUids: makeItems(11),
    })
  );
  await assertFails(
    setDoc(doc(aliceDb, 'tasks', 't-attachments-over'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      isPrivate: false,
      title: 'Too many attachments',
      attachments: makeItems(21),
    })
  );
  await assertFails(
    setDoc(doc(aliceDb, 'tasks', 't-subtasks-over'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      isPrivate: false,
      title: 'Too many subtasks',
      subtasks: makeItems(101),
    })
  );
  await assertFails(
    setDoc(doc(aliceDb, 'tasks', 't-bad-type'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      isPrivate: false,
      title: 'Bad array type',
      watcherUids: 'not-a-list',
    })
  );

  // Task update: exceeding caps denied (prevents Update Bypass)
  await assertFails(
    updateDoc(doc(aliceDb, 'tasks', 't-bounds-ok'), { watcherUids: makeItems(11) })
  );
  await assertFails(
    updateDoc(doc(aliceDb, 'tasks', 't-bounds-ok'), { sharedAssigneeIds: makeItems(11) })
  );
  await assertFails(
    updateDoc(doc(aliceDb, 'tasks', 't-bounds-ok'), { reminders: makeItems(26) })
  );
  await assertFails(
    updateDoc(doc(aliceDb, 'tasks', 't-bounds-ok'), { subtasks: makeItems(101) })
  );
  await assertFails(
    updateDoc(doc(aliceDb, 'tasks', 't-bounds-ok'), { tagIds: makeItems(31) })
  );
  await assertFails(
    updateDoc(doc(aliceDb, 'tasks', 't-bounds-ok'), { attachments: makeItems(21) })
  );

  // Note create: valid boundary sizes succeed
  await assertSucceeds(
    setDoc(doc(aliceDb, 'notes', 'n-bounds-ok'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      isPrivate: false,
      title: 'Bounded note',
      assignedUserIds: makeItems(10),
      tagIds: makeItems(30),
      checklist: makeItems(200),
      attachments: makeItems(20),
      customFields: makeItems(50),
    })
  );

  // Note create: exceeding caps or type juggling denied
  await assertFails(
    setDoc(doc(aliceDb, 'notes', 'n-attachments-over'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      isPrivate: false,
      title: 'Too many attachments',
      attachments: makeItems(21),
    })
  );
  await assertFails(
    setDoc(doc(aliceDb, 'notes', 'n-checklist-over'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      isPrivate: false,
      title: 'Too many checklist items',
      checklist: makeItems(201),
    })
  );
  await assertFails(
    setDoc(doc(aliceDb, 'notes', 'n-bad-type'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      isPrivate: false,
      title: 'Bad checklist type',
      checklist: 'not-a-list',
    })
  );

  // Note update: exceeding caps denied
  await assertFails(
    updateDoc(doc(aliceDb, 'notes', 'n-bounds-ok'), { assignedUserIds: makeItems(11) })
  );
  await assertFails(
    updateDoc(doc(aliceDb, 'notes', 'n-bounds-ok'), { tagIds: makeItems(31) })
  );
  await assertFails(
    updateDoc(doc(aliceDb, 'notes', 'n-bounds-ok'), { checklist: makeItems(201) })
  );
  await assertFails(
    updateDoc(doc(aliceDb, 'notes', 'n-bounds-ok'), { attachments: makeItems(21) })
  );
  await assertFails(
    updateDoc(doc(aliceDb, 'notes', 'n-bounds-ok'), { customFields: makeItems(51) })
  );
});

test('tasks, notes, and lists restrict isPrivate transitions to the owner only (Low Rules Hardening)', async () => {
  await seedWorkspace();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'tasks', 't-shared-assigned'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      assigneeId: 'bob',
      assignmentStatus: 'accepted',
      isPrivate: false,
      title: 'Assigned to Bob',
    });
    await setDoc(doc(db, 'notes', 'n-shared-priv-test'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      isPrivate: false,
      title: 'Shared note',
    });
    await setDoc(doc(db, 'lists', 'l-shared-priv-test'), {
      householdId: 'hh-1',
      ownerId: 'alice',
      isPrivate: false,
      name: 'Shared list',
    });
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();

  // Non-owner (even assignee Bob on a shared task) cannot flip isPrivate -> true or delete isPrivate
  await assertFails(updateDoc(doc(bobDb, 'tasks', 't-shared-assigned'), { isPrivate: true }));
  await assertFails(updateDoc(doc(bobDb, 'tasks', 't-shared-assigned'), { isPrivate: deleteField() }));
  await assertFails(updateDoc(doc(bobDb, 'notes', 'n-shared-priv-test'), { isPrivate: true }));
  await assertFails(updateDoc(doc(bobDb, 'lists', 'l-shared-priv-test'), { isPrivate: true }));

  // Non-owner can still edit other fields while leaving isPrivate unchanged
  await assertSucceeds(updateDoc(doc(bobDb, 'tasks', 't-shared-assigned'), { title: 'Bob edited title' }));
  await assertSucceeds(updateDoc(doc(bobDb, 'notes', 'n-shared-priv-test'), { title: 'Bob edited note' }));
  await assertSucceeds(updateDoc(doc(bobDb, 'lists', 'l-shared-priv-test'), { name: 'Bob renamed list' }));

  // Owner Alice CAN flip isPrivate false -> true and true -> false on tasks, notes, and lists
  await assertSucceeds(updateDoc(doc(aliceDb, 'tasks', 't-shared-assigned'), { isPrivate: true }));
  await assertSucceeds(updateDoc(doc(aliceDb, 'tasks', 't-shared-assigned'), { isPrivate: false }));
  await assertSucceeds(updateDoc(doc(aliceDb, 'notes', 'n-shared-priv-test'), { isPrivate: true }));
  await assertSucceeds(updateDoc(doc(aliceDb, 'notes', 'n-shared-priv-test'), { isPrivate: false }));
  await assertSucceeds(updateDoc(doc(aliceDb, 'lists', 'l-shared-priv-test'), { isPrivate: true }));
  await assertSucceeds(updateDoc(doc(aliceDb, 'lists', 'l-shared-priv-test'), { isPrivate: false }));
});

test('sharedUpdateActorRateLimits is completely inaccessible from client SDKs (M1)', async () => {
  await seedWorkspace();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'sharedUpdateActorRateLimits', 'alice'), {
      timestamps: [Date.now()],
    });
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const anonDb = testEnv.unauthenticatedContext().firestore();

  await assertFails(getDoc(doc(anonDb, 'sharedUpdateActorRateLimits', 'alice')));
  await assertFails(getDoc(doc(aliceDb, 'sharedUpdateActorRateLimits', 'alice')));
  await assertFails(
    setDoc(doc(aliceDb, 'sharedUpdateActorRateLimits', 'alice'), { timestamps: [] })
  );
  await assertFails(
    updateDoc(doc(aliceDb, 'sharedUpdateActorRateLimits', 'alice'), { timestamps: [] })
  );
  await assertFails(deleteDoc(doc(aliceDb, 'sharedUpdateActorRateLimits', 'alice')));
});

test('driveSecrets and driveSyncRateLimits are completely inaccessible from client SDKs', async () => {
  await seedWorkspace();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'driveSecrets', 'alice'), {
      uid: 'alice',
      refreshToken: 'secret-refresh-token',
      accessToken: 'secret-access-token',
    });
    await setDoc(doc(db, 'driveSyncRateLimits', 'alice'), {
      attempts: [Date.now()],
    });
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const anonDb = testEnv.unauthenticatedContext().firestore();

  for (const colName of ['driveSecrets', 'driveSyncRateLimits']) {
    await assertFails(getDoc(doc(anonDb, colName, 'alice')));
    await assertFails(getDoc(doc(aliceDb, colName, 'alice')));
    await assertFails(setDoc(doc(aliceDb, colName, 'alice'), { hacked: true }));
    await assertFails(updateDoc(doc(aliceDb, colName, 'alice'), { hacked: true }));
    await assertFails(deleteDoc(doc(aliceDb, colName, 'alice')));
  }
});
