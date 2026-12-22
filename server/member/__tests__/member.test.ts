import { Member, UserSubscription } from 'server/models';
import { expectCreatedActivityItem, login, modelize, setup, teardown } from 'stubstub';

import { createMember, getMembersForScope } from '../queries';

const models = modelize`
    User willBeCommunityViewer {}
    User willBePubViewer {}
    User willBeCollectionManager {}
    User friendOfThePubAdmin {}
	User willBeSubscribed {
		UserNotificationPreferences {
			subscribeToPubsAsMember: true
		}
	}
	User willNotBeSubscribed {
		UserNotificationPreferences {
			subscribeToPubsAsMember: false
		}
	}
    Community community {
		Member communityAdminMember {
			permissions: "admin"
			User admin {}
		}
        Member communityManagerMember {
            permissions: "manage"
            User communityManager {}
        }
        Member disillusionedCommunityAdminMember {
            permissions: "manage"
            User disillusionedCommunityAdmin {}
        }
        Member communityViewerMember {
            permissions: "view"
            User communityViewer {}
        }
        Collection collection {
            Member youCanDemoteMe {
                permissions: "manage"
                User iCannotElevateYou {}
            }
            Member youCannotElevateMe {
                permissions: "manage"
                User iCanDemoteYou {}
            }
            Member aCommunityManagerCanPromoteMe {
                permissions: "view"
                User {}
            }
            Member anotherMember {
                permissions: "manage"
                User iCanCreateAPubViewer {}
            }
            Member yetAnotherMember {
                permissions: "edit"
                User iCannotCreateAPubViewer {}
            }
            CollectionPub {
				rank: "h"
                Pub pub {
					createPubCreator: false
                    Member pubAdminMember {
                        permissions: "admin"
                        User pubAdmin {}
                    }
                    Member youCannotPromoteMeToAdmin {
                        permissions: "edit"
                        User {}
                    }
                    Member iWillBeDeleted {
                        permissions: "manage"
                        User {}
                    }
                }
            }
        }
        Collection someOtherCollection {
            Member {
                permissions: "admin"
                User iCannotCreateMemberInOtherScope {}
            }
			CollectionPub {
				rank: "0"
				Pub someOtherPub {
					createPubCreator: false
					Member someOtherPubMember {
						permissions: "view"
						User {}
					}
				}
			}
        }
		Collection yetAnotherCollection {
			Member memberFromAnotherCollection {
				permissions: "view"
				User {}
			}
			CollectionPub {
				rank: "0"
				pub: pub
			}
		}
    }
    Community otherCommunity {
        Member otherCommunityAdminMember {
            permissions: "admin"
            User otherCommunityAdmin {}
        }
		Collection otherCommunityCollection {
			Member {
				permissions: "admin"
				User otherCommunityCollectionAdmin {}
			}
		}
		Collection anotherCommunityCollection {
			Member anotherCommunityCollectionAdminMember {
				permissions: "admin"
				User anotherCommunityCollectionAdmin {}
			}
		}
    }
`;

setup(beforeAll, async () => {
	await models.resolve();
});

teardown(afterAll);

describe('getMembersForScope', () => {
	it('finds the correct Members for a Community', async () => {
		const {
			community,
			communityAdminMember,
			communityManagerMember,
			disillusionedCommunityAdminMember,
			communityViewerMember,
		} = models;
		const communityMembers = [
			communityAdminMember,
			communityManagerMember,
			disillusionedCommunityAdminMember,
			communityViewerMember,
		];
		const members = await getMembersForScope({ communityId: community.id });

		expect(new Set(members.map((m) => m.id))).toEqual(
			new Set(communityMembers.map((m) => m.id)),
		);
	});

	it('finds the correct Members for a Collection', async () => {
		const {
			community,
			collection,
			communityAdminMember,
			communityManagerMember,
			disillusionedCommunityAdminMember,
			communityViewerMember,
			youCanDemoteMe,
			youCannotElevateMe,
			aCommunityManagerCanPromoteMe,
			anotherMember,
			yetAnotherMember,
		} = models;
		const collectionMembers = [
			communityAdminMember,
			communityManagerMember,
			disillusionedCommunityAdminMember,
			communityViewerMember,
			youCanDemoteMe,
			youCannotElevateMe,
			aCommunityManagerCanPromoteMe,
			anotherMember,
			yetAnotherMember,
		];
		const members = await getMembersForScope({
			communityId: community.id,
			collectionId: collection.id,
		});
		expect(new Set(members.map((m) => m.id))).toEqual(
			new Set(collectionMembers.map((m) => m.id)),
		);
	});

	it('finds the correct Members for a Pub', async () => {
		const {
			community,
			pub,
			communityAdminMember,
			communityManagerMember,
			disillusionedCommunityAdminMember,
			communityViewerMember,
			youCanDemoteMe,
			youCannotElevateMe,
			aCommunityManagerCanPromoteMe,
			anotherMember,
			yetAnotherMember,
			memberFromAnotherCollection,
			pubAdminMember,
			youCannotPromoteMeToAdmin,
			iWillBeDeleted,
		} = models;
		const pubMembers = [
			communityAdminMember,
			communityManagerMember,
			disillusionedCommunityAdminMember,
			communityViewerMember,
			youCanDemoteMe,
			youCannotElevateMe,
			aCommunityManagerCanPromoteMe,
			anotherMember,
			yetAnotherMember,
			memberFromAnotherCollection,
			pubAdminMember,
			youCannotPromoteMeToAdmin,
			iWillBeDeleted,
		];
		const members = await getMembersForScope({
			communityId: community.id,
			pubId: pub.id,
		});
		expect(new Set(members.map((m) => m.id))).toEqual(new Set(pubMembers.map((m) => m.id)));
	});
});

describe('createMember()', () => {
	it("subscribes a user to a Pub's threads when they become a member, according to their notification preferences", async () => {
		const { willBeSubscribed, willNotBeSubscribed, pub } = models;
		await Promise.all(
			(
				[
					[willBeSubscribed, 1],
					[willNotBeSubscribed, 0],
				] as const
			).map(async ([user, count]) => {
				await createMember({
					target: { pubId: pub.id, userId: user.id },
					value: { permissions: 'view' },
				});
				expect(
					await UserSubscription.count({ where: { userId: user.id, pubId: pub.id } }),
				).toEqual(count);
			}),
		);
	});
});

type CreateMemberRequestOptions = {
	collection?: any;
	pub?: any;
	permissions?: any;
	user?: any;
	member?: any;
};

const createMemberRequest = ({
	collection,
	pub,
	permissions,
	user,
	member,
}: CreateMemberRequestOptions) => {
	const { community } = models;

	return {
		pubId: pub && pub.id,
		collectionId: collection && collection.id,
		communityId: community.id,
		targetUserId: user && user.id,
		id: member && member.id,
		value: { permissions },
	};
};

describe('/api/members', () => {
	it('allows a member at the Community scope to add other Community members', async () => {
		const { communityManager, willBeCommunityViewer } = models;
		const agent = await login(communityManager);
		const { body: member } = await expectCreatedActivityItem(
			agent
				.post('/api/members')
				.send(createMemberRequest({ permissions: 'view', user: willBeCommunityViewer }))
				.expect(201),
		).toMatchObject({
			kind: 'member-created',
			actorId: communityManager.id,
			payload: {
				userId: willBeCommunityViewer.id,
				permissions: 'view',
			},
		});
		expect(member.userId).toEqual(willBeCommunityViewer.id);
	});

	it('prevents a member from elevating their own permissions', async () => {
		const { communityManager, communityViewer, communityManagerMember, communityViewerMember } =
			models;
		await Promise.all(
			[
				[communityManager, communityManagerMember],
				[communityViewer, communityViewerMember],
			].map(async ([user, member]) =>
				(await login(user))
					.put('/api/members')
					.send(createMemberRequest({ permissions: 'admin', member }))
					.expect(403),
			),
		);
	});

	it('allows a member to reduce their own permissions', async () => {
		const { disillusionedCommunityAdmin, disillusionedCommunityAdminMember } = models;
		const agent = await login(disillusionedCommunityAdmin);
		const { body: member } = await agent
			.put('/api/members')
			.send(
				createMemberRequest({
					permissions: 'manage',
					member: disillusionedCommunityAdminMember,
				}),
			)
			.expect(200);
		expect(member.permissions).toEqual('manage');
	});

	it('prevents a member from elevating another member higher than their own permissions', async () => {
		const { collection, iCannotElevateYou, youCannotElevateMe } = models;
		const agent = await login(iCannotElevateYou);
		await agent
			.put('/api/members')
			.send(
				createMemberRequest({
					permissions: 'admin',
					collection,
					member: youCannotElevateMe,
				}),
			)
			.expect(403);
	});

	it('allows a member to demote a peer of equal rank', async () => {
		const { collection, iCanDemoteYou, youCanDemoteMe } = models;
		const agent = await login(iCanDemoteYou);
		const { body: member } = await agent
			.put('/api/members')
			.send(
				createMemberRequest({
					permissions: 'edit',
					collection,
					member: youCanDemoteMe,
				}),
			)
			.expect(200);
		expect(member.permissions).toEqual('edit');
	});

	it('prevents a Collection non-manager from creating a member in a Pub scope', async () => {
		const { iCannotCreateAPubViewer, willBePubViewer, collection, pub } = models;
		const agent = await login(iCannotCreateAPubViewer);
		await agent
			.post('/api/members')
			.send(
				createMemberRequest({
					permissions: 'view',
					collection,
					pub,
					user: willBePubViewer,
				}),
			)
			.expect(403);
	});

	it('prevents an admin of a collection from creating a member in a Pub that does not belong to the collection', async () => {
		const { iCannotCreateMemberInOtherScope, willBePubViewer, collection, pub } = models;
		const agent = await login(iCannotCreateMemberInOtherScope);
		await agent
			.post('/api/members')
			.send(
				createMemberRequest({
					permissions: 'view',
					collection,
					pub,
					user: willBePubViewer,
				}),
			)
			.expect(403);
	});

	let toBeDeletedId: string;
	it('allows a Community manager to create a member in a Collection scope', async () => {
		const { communityManager, willBeCollectionManager, collection } = models;
		const agent = await login(communityManager);
		const { body: member } = await agent
			.post('/api/members')
			.send(
				createMemberRequest({
					permissions: 'view',
					collection,
					user: willBeCollectionManager,
				}),
			)
			.expect(201);
		expect(member.userId).toEqual(willBeCollectionManager.id);
		toBeDeletedId = member.id;
	});

	it('allows a community manager to remove a member from a collection', async () => {
		expect(toBeDeletedId).toBeTruthy();
		const { communityManager, collection, community } = models;
		const agent = await login(communityManager);
		await agent
			.delete('/api/members')
			.send({
				communityId: community.id,
				collectionId: collection.id,
				id: toBeDeletedId,
			})
			.expect(200);

		const memberNow = await Member.findOne({ where: { id: toBeDeletedId } });
		expect(memberNow).toBeNull();
	});

	it('allows a Collection manager to create a member in a Pub scope', async () => {
		const { iCanCreateAPubViewer, willBePubViewer, collection, pub } = models;
		const agent = await login(iCanCreateAPubViewer);
		const { body: member } = await agent
			.post('/api/members')
			.send(
				createMemberRequest({
					permissions: 'view',
					collection,
					pub,
					user: willBePubViewer,
				}),
			)
			.expect(201);
		expect(member.userId).toEqual(willBePubViewer.id);
	});

	it('prevents a Community manager from promoting a member to admin in a Collection scope', async () => {
		const { communityManager, youCanDemoteMe, collection } = models;
		const agent = await login(communityManager);
		await agent
			.put('/api/members')
			.send(
				createMemberRequest({
					permissions: 'admin',
					collection,
					member: youCanDemoteMe,
				}),
			)
			.expect(403);
	});

	it('allows a Community manager to promote a member to manager in a Collection scope', async () => {
		const { communityManager, aCommunityManagerCanPromoteMe, collection } = models;
		const agent = await login(communityManager);
		const { body: member } = await agent
			.put('/api/members')
			.send(
				createMemberRequest({
					permissions: 'manage',
					collection,
					member: aCommunityManagerCanPromoteMe,
				}),
			)
			.expect(200);
		expect(member.permissions).toEqual('manage');
	});

	it('prevents a Community manager from promoting a member to admin in a Collection scope', async () => {
		const { communityManager, youCanDemoteMe, collection } = models;
		const agent = await login(communityManager);
		await agent
			.put('/api/members')
			.send(
				createMemberRequest({
					permissions: 'admin',
					collection,
					member: youCanDemoteMe,
				}),
			)
			.expect(403);
	});

	it('prevents a Collection manager from promoting a member to admin in a Pub scope', async () => {
		const { iCanCreateAPubViewer, youCannotPromoteMeToAdmin, collection, pub } = models;
		const agent = await login(iCanCreateAPubViewer);
		await agent
			.put('/api/members')
			.send(
				createMemberRequest({
					permissions: 'admin',
					collection,
					pub,
					member: youCannotPromoteMeToAdmin,
				}),
			)
			.expect(403);
	});

	it('allows a Collection manager to promote a member to manager in a Pub scope', async () => {
		const { iCanCreateAPubViewer, youCannotPromoteMeToAdmin, collection, pub } = models;
		const agent = await login(iCanCreateAPubViewer);
		const { body: member } = await expectCreatedActivityItem(
			agent
				.put('/api/members')
				.send(
					createMemberRequest({
						permissions: 'manage',
						collection,
						pub,
						member: youCannotPromoteMeToAdmin,
					}),
				)
				.expect(200),
		).toMatchObject({
			kind: 'member-updated',
			actorId: iCanCreateAPubViewer.id,
			pubId: pub.id,
			payload: {
				pub: {
					title: pub.title,
				},
				permissions: {
					from: 'edit',
					to: 'manage',
				},
			},
		});
		expect(member.permissions).toEqual('manage');
	});

	it('prevents a Pub admin from adding members at higher scopes', async () => {
		const { pubAdmin, friendOfThePubAdmin } = models;
		const agent = await login(pubAdmin);
		await agent
			.post('/api/members')
			.send(
				createMemberRequest({
					permissions: 'view',
					user: friendOfThePubAdmin,
				}),
			)
			.expect(403);
	});

	it('prevents Community admins from wreaking havoc on other Communities', async () => {
		const { otherCommunityAdmin, pub } = models;
		const agent = await login(otherCommunityAdmin);
		await agent
			.post('/api/members')
			.send(
				createMemberRequest({
					permissions: 'view',
					pub,
					user: otherCommunityAdmin,
				}),
			)
			.expect(403);
	});

	it('prevents Community admins from adding members to a Collection in another Community', async () => {
		const { admin, otherCommunityCollection, friendOfThePubAdmin } = models;
		const agent = await login(admin);
		await agent
			.post('/api/members')
			.send(
				createMemberRequest({
					permissions: 'admin',
					collection: otherCommunityCollection,
					user: friendOfThePubAdmin,
				}),
			)
			.expect(404);
		const created = await Member.findOne({
			where: { userId: friendOfThePubAdmin.id, collectionId: otherCommunityCollection.id },
		});
		expect(created).toBeNull();
	});

	it('prevents Community admins from editing or removing members of another Community', async () => {
		const { admin, otherCommunityCollection, otherCommunityAdminMember } = models;
		const agent = await login(admin);
		await agent
			.put('/api/members')
			.send(
				createMemberRequest({
					permissions: 'view',
					collection: otherCommunityCollection,
					member: otherCommunityAdminMember,
				}),
			)
			.expect(404);
		await agent
			.delete('/api/members')
			.send(
				createMemberRequest({
					collection: otherCommunityCollection,
					member: otherCommunityAdminMember,
				}),
			)
			.expect(404);
		const memberNow = await Member.findOne({ where: { id: otherCommunityAdminMember.id } });
		expect(memberNow?.permissions).toEqual('admin');
	});

	it('allows a Pub admin to remove members with lower permissions in the same scope', async () => {
		const { pub, pubAdmin, youCannotPromoteMeToAdmin } = models;
		const agent = await login(pubAdmin);
		await agent
			.delete('/api/members')
			.send(
				createMemberRequest({
					pub,
					member: youCannotPromoteMeToAdmin,
				}),
			)
			.expect(200);
		const memberNow = await Member.findOne({ where: { id: youCannotPromoteMeToAdmin.id } });
		expect(memberNow).toBeNull();
	});

	it('allows a Collection manager to remove members with lower permissions in the same scope', async () => {
		const { pub, collection, iCanDemoteYou, iWillBeDeleted } = models;
		const agent = await login(iCanDemoteYou);
		await expectCreatedActivityItem(
			agent
				.delete('/api/members')
				.send(
					createMemberRequest({
						pub,
						collection,
						member: iWillBeDeleted,
					}),
				)
				.expect(200),
		).toMatchObject({
			kind: 'member-removed',
			actorId: iCanDemoteYou.id,
			payload: { userId: iWillBeDeleted.userId },
		});
		const memberNow = await Member.findOne({ where: { id: iWillBeDeleted.id } });
		expect(memberNow).toBeNull();
	});

	it('prevents a Collection manager from removing admins in a Pub scope', async () => {
		const { pub, collection, iCanDemoteYou, pubAdminMember } = models;
		const agent = await login(iCanDemoteYou);
		await agent
			.delete('/api/members')
			.send(
				createMemberRequest({
					pub,
					collection,
					member: pubAdminMember,
				}),
			)
			.expect(403);
		const memberNow = await Member.findOne({ where: { id: pubAdminMember.id } });
		expect(memberNow?.id).toEqual(pubAdminMember.id);
	});

	it('allows a member who is a manager to remove themselves', async () => {
		// This user demoted themselves to manager in a previous test
		const { disillusionedCommunityAdmin, disillusionedCommunityAdminMember } = models;
		const agent = await login(disillusionedCommunityAdmin);
		await agent
			.delete('/api/members')
			.send(
				createMemberRequest({
					member: disillusionedCommunityAdminMember,
				}),
			)
			.expect(200);
		const memberNow = await Member.findOne({
			where: { id: disillusionedCommunityAdminMember.id },
		});
		expect(memberNow).toBeNull();
	});
});

describe('activity digest', () => {
	const subscribe = async (actor: any, member: any, subscribedToActivityDigest: boolean) =>
		(await login(actor)).put('/api/members').send({
			id: member.id,
			communityId: models.community.id,
			value: { subscribedToActivityDigest },
		});

	it('can be turned on only by the member', async () => {
		const { admin, community } = models;
		const member = await Member.create({
			userId: models.willNotBeSubscribed.id,
			communityId: community.id,
			permissions: 'manage',
		});
		expect((await subscribe(admin, member, true)).status).toBe(403);
		expect((await subscribe(models.willNotBeSubscribed, member, true)).status).toBe(200);
		expect((await member.reload()).subscribedToActivityDigest).toBe(true);
		expect((await subscribe(admin, member, true)).status).toBe(200);
		expect((await subscribe(admin, member, false)).status).toBe(200);
		expect((await member.reload()).subscribedToActivityDigest).toBe(false);
		await member.destroy();
	});
});

const getHost = (community: any) => `${community.subdomain}.pubpub.org`;

let adminAgent: Awaited<ReturnType<typeof login>>;

describe('GET /api/members', () => {
	beforeEach(async () => {
		adminAgent = await login(models.admin);
		adminAgent.set('Host', getHost(models.community));
	});

	it('should allow you to query members of your own community', async () => {
		const { body: members } = await adminAgent
			.get(`/api/members?communityId=${models.community.id}`)
			.expect(200);

		expect(members.length).toEqual(4);
	});

	it('should allow you to query members of a collection in your community', async () => {
		const { collection } = models;
		const { body: members } = await adminAgent
			.get(`/api/members?collectionId=${collection.id}`)
			.expect(200);

		expect(members.length).toEqual(5);
	});

	it('should not allow you to query members of a collection in another community', async () => {
		const { otherCommunityCollection, anotherCommunityCollection } = models;
		const { body: members } = await adminAgent
			.get(`/api/members?collectionId=${otherCommunityCollection.id}`)
			.expect(200);

		expect(members).toEqual([]);

		const { body: twoCollectionMembers } = await adminAgent
			.get(
				`/api/members?collectionId=${encodeURIComponent(
					JSON.stringify([otherCommunityCollection.id, anotherCommunityCollection.id]),
				)}`,
			)
			.expect(200);

		expect(twoCollectionMembers).toEqual([]);
	});

	it('should allow you to query members of multiple pubs and collections', async () => {
		const { collection, someOtherCollection, yetAnotherCollection, pub, someOtherPub } = models;

		const { body: members } = await adminAgent
			.get(
				`/api/members?collectionId=${encodeURIComponent(
					JSON.stringify([
						collection.id,
						someOtherCollection.id,
						yetAnotherCollection.id,
					]),
				)}&limit=100`,
			)
			.expect(200);

		expect(members.length).toEqual(7);

		const { body: pubMembers } = await adminAgent
			.get(`/api/members?pubId[]=${pub.id}&pubId[]=${someOtherPub.id}`)
			.expect(200);

		expect(pubMembers.length).toEqual(5);
	});

	it('should not allow you to query members from other communities if you know their id', async () => {
		const { anotherCommunityCollectionAdminMember } = models;

		await adminAgent
			.get(`/api/members/${anotherCommunityCollectionAdminMember.id}`)
			.expect(404);
	});

	it('should allow you to get all members which are admins', async () => {
		const { body: members } = await adminAgent
			.get(`/api/members?permissions=admin&communityId=${models.community.id}`)
			.expect(200);

		expect(members.length).toEqual(1);
	});
});
