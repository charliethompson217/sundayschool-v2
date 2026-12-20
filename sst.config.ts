/// <reference path="./.sst/platform/config.d.ts" />

export default $config({
  app(input) {
    return {
      name: 'sundayschool-v2',
      region: 'us-east-2',
      home: 'aws',
      watch: ['src', 'functions', 'types'],
    };
  },
  async run() {
    // ── Secrets ──────────────────────────────────────────────────────────────

    const espnWebhookSecret = new sst.Secret('EspnWebhookSecret');
    const signupSetupCode = new sst.Secret('SignupSetupCode', 'disabled');

    // ── DynamoDB: Users ──────────────────────────────────────────────────────
    //
    // Access patterns:
    //   - Get user by immutable UUID  → PK: USER#<id>,    SK: #META
    //   - Get user by email (auth)    → GSI1 PK: EMAIL#<email>

    const usersTable = new sst.aws.Dynamo('UsersTable', {
      fields: {
        pk: 'string',
        sk: 'string',
        gsi1pk: 'string',
        gsi1sk: 'string',
      },
      primaryIndex: { hashKey: 'pk', rangeKey: 'sk' },
      globalIndexes: {
        gsi1: { hashKey: 'gsi1pk', rangeKey: 'gsi1sk' },
      },
    });

    // ── Cognito ──────────────────────────────────────────────────────────────
    //
    // PreSignUp enforces the signup policy and PostConfirmation creates the
    // DynamoDB user record with an immutable UUID. Admin status is managed
    // entirely in DynamoDB — no Cognito groups are used for authorization.

    const userPool = new sst.aws.CognitoUserPool('UserPool', {
      usernames: ['email'],
      transform: {
        userPool: { userAttributeUpdateSettings: { attributesRequireVerificationBeforeUpdates: ['email'] } },
      },
      triggers: {
        preSignUp: {
          handler: 'functions/triggers/cognito-pre-signup.handler',
          link: [usersTable],
          environment: { SIGNUP_SETUP_CODE: signupSetupCode.value },
        },
        postConfirmation: {
          handler: 'functions/triggers/cognito-post-confirmation.handler',
          link: [usersTable],
        },
      },
    });

    const client = userPool.addClient('WebClient', {
      transform: {
        client: { preventUserExistenceErrors: 'ENABLED' },
      },
    });

    const cognitoAuth = new sst.Linkable('CognitoAuth', {
      properties: { userPoolId: userPool.id, clientId: client.id },
    });

    new sst.aws.CognitoIdentityPool('IdentityPool', {
      userPools: [{ userPool: userPool.id, client: client.id }],
      transform: { identityPool: { allowUnauthenticatedIdentities: false } },
    });

    // ── DynamoDB: ESPN raw game data ─────────────────────────────────────────

    const espnGames = new sst.aws.Dynamo('EspnGames', {
      fields: {
        pk: 'string',
        sk: 'string',
        year: 'string',
        gsi1pk: 'string',
        gsi1sk: 'string',
      },
      primaryIndex: { hashKey: 'pk', rangeKey: 'sk' },
      globalIndexes: {
        byYear: { hashKey: 'year', rangeKey: 'pk' },
        gsi1: { hashKey: 'gsi1pk', rangeKey: 'gsi1sk' },
      },
    });

    // ── DynamoDB: App schedule / lineup config ─────────────────────────────
    //
    // Stores app-owned weekly schedule configuration, separate from raw ESPN data.
    //
    // Item types:
    //   PK: SEASON#<year>#TYPE#<seasonType>#WEEK#<week>, SK: META
    //     - week-level settings / visibility / submission windows
    //
    //   PK: SEASON#<year>#TYPE#<seasonType>#WEEK#<week>, SK: GAME#<order>#<gameId>
    //     - one configured game entry for the week
    //
    // GSI1:
    //   - season overview of week META items
    //   PK: SEASON#<year>#TYPE#<seasonType>
    //   SK: WEEK#<week>#META

    const schedulesTable = new sst.aws.Dynamo('SchedulesTable', {
      fields: {
        pk: 'string',
        sk: 'string',
        year: 'string',
        gsi1pk: 'string',
        gsi1sk: 'string',
      },
      primaryIndex: { hashKey: 'pk', rangeKey: 'sk' },
      globalIndexes: {
        byYear: { hashKey: 'year', rangeKey: 'pk' },
        gsi1: { hashKey: 'gsi1pk', rangeKey: 'gsi1sk' },
      },
    });

    // ── DynamoDB: User picks ──────────────────────────────────────────────────
    //
    // Stores both regular season weekly picks and playoffs bets.
    // One item per user per week — the full submission is stored as a JSON blob.
    //
    // Access patterns:
    //   - Get/put own picks for a week   → PK: USER#<userId>,                       SK: SEASON#<year>#TYPE#<seasonType>#WEEK#<week>
    //   - Get all picks for a user/year  → Query PK: USER#<userId>, SK begins_with SEASON#<year>
    //   - Get all users' picks for week  → GSI1 PK: SEASON#<year>#TYPE#<seasonType>#WEEK#<week>
    //                                       GSI1 SK: USER#<userId>

    const picksTable = new sst.aws.Dynamo('PicksTable', {
      fields: {
        pk: 'string',
        sk: 'string',
        year: 'string',
        gsi1pk: 'string',
        gsi1sk: 'string',
      },
      primaryIndex: { hashKey: 'pk', rangeKey: 'sk' },
      globalIndexes: {
        byYear: { hashKey: 'year', rangeKey: 'sk' },
        gsi1: { hashKey: 'gsi1pk', rangeKey: 'gsi1sk' },
      },
    });

    const picksAccess = new sst.Linkable('PicksAccess', {
      properties: { name: picksTable.name },
      include: [
        sst.aws.permission({
          actions: ['dynamodb:GetItem', 'dynamodb:Query'],
          resources: [picksTable.arn, $interpolate`${picksTable.arn}/index/*`],
        }),
      ],
    });

    const espnRead = new sst.Linkable('EspnRead', {
      properties: { name: espnGames.name },
      include: [
        sst.aws.permission({
          actions: ['dynamodb:Query'],
          resources: [espnGames.arn, $interpolate`${espnGames.arn}/index/*`],
        }),
      ],
    });
    const signupStatusRead = new sst.Linkable('SignupStatusRead', {
      properties: { name: usersTable.name },
      include: [sst.aws.permission({ actions: ['dynamodb:GetItem', 'dynamodb:Scan'], resources: [usersTable.arn] })],
    });

    // ── Internal ingest API (machine-to-machine only) ────────────────────────

    const ingestApi = new sst.aws.ApiGatewayV2('IngestApi');

    ingestApi.route('POST /internal/espn-ingest', {
      handler: 'functions/routes/espn/espn-ingest.handler',
      link: [espnGames, espnWebhookSecret, schedulesTable],
    });

    // ── User API (Cognito JWT authenticated) ─────────────────────────────────
    //
    // Authenticated routes use withAuth, which verifies the Cognito ID token,
    // checks the Cognito subject against the DynamoDB account, and passes the profile
    // to the handler. Admin/role checks are performed against DynamoDB fields.

    const userApi = new sst.aws.ApiGatewayV2('UserApi', {
      cors: {
        allowOrigins: ['*'],
        allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
        allowHeaders: ['Authorization', 'Content-Type'],
      },
    });

    userApi.route('GET /signup/status', {
      handler: 'functions/routes/users/signup-status.handler',
      link: [signupStatusRead],
    });

    const authorizer = userApi.addAuthorizer({
      name: 'CognitoSession',
      jwt: {
        issuer: $interpolate`https://cognito-idp.${aws.getRegionOutput().name}.amazonaws.com/${userPool.id}`,
        audiences: [client.id],
      },
    });
    const authenticatedRoute = (path: string, handler: Parameters<typeof userApi.route>[1]) =>
      userApi.route(path, handler, { auth: { jwt: { authorizer: authorizer.id } } });

    authenticatedRoute('GET /me', {
      handler: 'functions/routes/users/user-me.handler',
      link: [usersTable, cognitoAuth],
    });

    authenticatedRoute('GET /admin/users', {
      handler: 'functions/routes/admin/users-get.handler',
      link: [usersTable, cognitoAuth],
    });

    authenticatedRoute('GET /admin/signup-settings', {
      handler: 'functions/routes/admin/signup-settings.get',
      link: [usersTable, cognitoAuth],
    });

    authenticatedRoute('PUT /admin/signup-settings', {
      handler: 'functions/routes/admin/signup-settings.update',
      link: [usersTable, cognitoAuth],
    });

    authenticatedRoute('PUT /admin/users/{userId}/admin', {
      handler: 'functions/routes/admin/users-admin.grant',
      link: [usersTable, cognitoAuth],
    });

    authenticatedRoute('DELETE /admin/users/{userId}/admin', {
      handler: 'functions/routes/admin/users-admin.remove',
      link: [usersTable, cognitoAuth],
    });

    authenticatedRoute('PUT /admin/users/{userId}/active', {
      handler: 'functions/routes/admin/users-active.handler',
      link: [usersTable, cognitoAuth],
    });

    authenticatedRoute('GET /schedules', {
      handler: 'functions/routes/schedules/schedules-list.handler',
      link: [schedulesTable, espnGames, usersTable, cognitoAuth],
    });

    authenticatedRoute('GET /schedules/{year}/{seasonType}/{week}', {
      handler: 'functions/routes/schedules/schedules-get.handler',
      link: [schedulesTable, espnGames, usersTable, cognitoAuth],
    });

    authenticatedRoute('POST /admin/schedules/{year}/{seasonType}/{week}', {
      handler: 'functions/routes/admin/schedules-insert.handler',
      link: [schedulesTable, espnGames, usersTable, cognitoAuth],
    });

    authenticatedRoute('PUT /admin/schedules/{year}/{seasonType}/{week}', {
      handler: 'functions/routes/admin/schedules-update.handler',
      link: [schedulesTable, espnGames, usersTable, cognitoAuth],
    });

    authenticatedRoute('GET /submissions/{year}/{seasonType}', {
      handler: 'functions/routes/submissions/submissions-list.handler',
      link: [picksAccess, usersTable, cognitoAuth],
    });

    authenticatedRoute('GET /submissions/{year}/{seasonType}/{week}', {
      handler: 'functions/routes/submissions/submissions-get.handler',
      link: [picksAccess, usersTable, cognitoAuth],
    });

    authenticatedRoute('PUT /submissions/{year}/{seasonType}/{week}', {
      handler: 'functions/routes/submissions/submissions-put.handler',
      permissions: [{ actions: ['dynamodb:PutItem'], resources: [picksTable.arn] }],
      link: [picksAccess, schedulesTable, espnGames, usersTable, cognitoAuth],
    });

    authenticatedRoute('GET /results/{year}', {
      handler: 'functions/routes/results/season-results-get.handler',
      link: [picksAccess, schedulesTable, espnGames, usersTable, cognitoAuth],
    });

    authenticatedRoute('GET /results/{year}/{week}', {
      handler: 'functions/routes/results/results-get.handler',
      link: [picksAccess, schedulesTable, espnGames, usersTable, cognitoAuth],
    });

    authenticatedRoute('GET /pots/{year}', {
      handler: 'functions/routes/results/pots-get.handler',
      link: [picksAccess, schedulesTable, espnGames, usersTable, cognitoAuth],
    });

    authenticatedRoute('GET /playoffs/{year}', {
      handler: 'functions/routes/results/playoff-results-get.handler',
      link: [picksAccess, schedulesTable, espnGames, usersTable, cognitoAuth],
    });

    authenticatedRoute('GET /playoffs/{year}/{week}/budget', {
      handler: 'functions/routes/submissions/playoff-budget-get.handler',
      link: [picksAccess, schedulesTable, espnGames, usersTable, cognitoAuth],
    });

    authenticatedRoute('GET /admin/submissions/{year}/{seasonType}/{week}', {
      handler: 'functions/routes/admin/submissions-get.handler',
      link: [picksAccess, usersTable, cognitoAuth],
    });

    // ── Public games API (no auth) ───────────────────────────────────────────
    //
    // Read-only. Supports:
    //   GET /espn/games/{gameId}           — single game lookup via GSI
    //   GET /espn/games?year=              — all games for a year
    //   GET /espn/games?year=&seasonType=  — all games for a season type
    //   GET /espn/games?year=&seasonType=&week= — all games for a specific week

    const gamesApi = new sst.aws.ApiGatewayV2('GamesApi', {
      cors: {
        allowOrigins: ['*'],
        allowMethods: ['GET', 'OPTIONS'],
        allowHeaders: ['Content-Type'],
      },
    });

    gamesApi.route('GET /espn/games', {
      handler: 'functions/routes/espn/espn-get.listHandler',
      link: [espnRead],
    });

    gamesApi.route('GET /espn/games/{gameId}', {
      handler: 'functions/routes/espn/espn-get.getHandler',
      link: [espnRead],
    });

    // ── Static site (frontend) ───────────────────────────────────────────────

    const site = new sst.aws.StaticSite('Site', {
      path: '.',
      build: {
        command: 'npm run build',
        output: 'dist',
      },
      dev: {
        command: 'vite --host',
      },
      environment: {
        VITE_USER_POOL_ID: userPool.id,
        VITE_USER_POOL_CLIENT_ID: client.id,
        VITE_USER_API_URL: userApi.url,
        VITE_ESPN_API_URL: gamesApi.url,
      },
    });

    return {
      SiteUrl: site.url,
      IngestApiUrl: ingestApi.url,
      UserApiUrl: userApi.url,
      GamesApiUrl: gamesApi.url,
    };
  },
});
