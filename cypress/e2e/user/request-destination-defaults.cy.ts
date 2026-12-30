const destinations = [
  {
    key: 'movie',
    serviceType: 'radarr',
    serverId: 1,
    name: 'Movies HD',
    isDefault: true,
  },
  {
    key: 'movie',
    serviceType: 'radarr',
    serverId: 2,
    name: 'Movies Archive',
    isDefault: false,
  },
  {
    key: 'movie4k',
    serviceType: 'radarr',
    serverId: 3,
    name: 'Movies 4K',
    isDefault: true,
  },
  {
    key: 'tv',
    serviceType: 'sonarr',
    serverId: 1,
    name: 'Series HD',
    isDefault: true,
  },
  {
    key: 'tv4k',
    serviceType: 'sonarr',
    serverId: 2,
    name: 'Series 4K',
    isDefault: true,
  },
  {
    key: 'music',
    serviceType: 'lidarr',
    serverId: 1,
    name: 'Lidarr',
    isDefault: true,
  },
  {
    key: 'music',
    serviceType: 'aurral',
    serverId: 1,
    name: 'Aurral',
    isDefault: false,
  },
  {
    key: 'music',
    serviceType: 'droppedneedle',
    serverId: 1,
    name: 'Dropped Needle',
    isDefault: false,
  },
  {
    key: 'ebook',
    serviceType: 'readarr',
    serverId: 1,
    name: 'Readarr Ebooks',
    isDefault: true,
  },
  {
    key: 'ebook',
    serviceType: 'readarr',
    serverId: 2,
    name: 'BookOrbit Ebooks',
    isDefault: false,
  },
  {
    key: 'audiobook',
    serviceType: 'readarr',
    serverId: 2,
    name: 'BookOrbit Audiobooks',
    isDefault: true,
  },
  {
    key: 'comic',
    serviceType: 'mylar',
    serverId: 1,
    name: 'Mylar',
    isDefault: true,
  },
  {
    key: 'comic',
    serviceType: 'kapowarr',
    serverId: 1,
    name: 'Kapowarr',
    isDefault: false,
  },
  {
    key: 'comic',
    serviceType: 'backissue',
    serverId: 1,
    name: 'Backissue',
    isDefault: false,
  },
  {
    key: 'magazine',
    serviceType: 'lazylibrarian',
    serverId: 1,
    name: 'LazyLibrarian',
    isDefault: true,
  },
  {
    key: 'sports',
    serviceType: 'sportarr',
    serverId: 1,
    name: 'Sportarr',
    isDefault: true,
  },
  {
    key: 'adult',
    serviceType: 'whisparr',
    serverId: 1,
    name: 'Whisparr',
    isDefault: true,
  },
];

describe('Per-user request destination defaults', () => {
  beforeEach(() => {
    cy.loginAsAdmin();
    cy.request('/api/v1/auth/me').then(({ body }) =>
      cy.request('POST', `/api/v1/user/${body.id}/settings/interface-theme`, {
        theme: 'seerrNGJ',
      })
    );

    cy.intercept('GET', '/api/v1/service/radarr', {
      body: [
        {
          id: 1,
          name: 'Main Radarr',
          is4k: false,
          isDefault: true,
          activeDirectory: '/media/Movies',
        },
      ],
    });
    cy.intercept('GET', '/api/v1/service/radarr/1', {
      body: {
        server: {
          id: 1,
          name: 'Main Radarr',
          is4k: false,
          isDefault: true,
          activeProfileId: 1,
          activeDirectory: '/media/Movies',
          activeTags: [],
        },
        profiles: [{ id: 1, name: 'HD-1080p' }],
        rootFolders: [{ id: 1, path: '/media/Movies', freeSpace: 1000000000 }],
        tags: [],
      },
    });
    for (const service of ['sonarr', 'lidarr', 'readarr']) {
      cy.intercept('GET', `/api/v1/service/${service}`, { body: [] });
    }
    cy.intercept('GET', '/api/v1/service/comic', { body: [] });
    cy.intercept('GET', '/api/v1/service/request-destinations', {
      body: destinations,
    }).as('getRequestDestinations');
    cy.intercept('POST', '/api/v1/user/*/settings/main', (request) => {
      request.reply({
        statusCode: 200,
        body: {
          ...request.body,
          requestDestinationDefaults: request.body.requestDestinationDefaults,
        },
      });
    }).as('saveUserSettings');

    cy.visit('/profile/settings/main');
    cy.wait('@getRequestDestinations');
    cy.contains('Loading folders').should('not.exist');
    cy.contains('label', 'Default Request Destinations')
      .scrollIntoView()
      .should('be.visible');
  });

  it('lists every configured category and saves separate ebook and audiobook defaults', () => {
    cy.viewport(1440, 900);
    const keys = [
      'movie',
      'movie4k',
      'tv',
      'tv4k',
      'music',
      'ebook',
      'audiobook',
      'comic',
      'magazine',
      'sports',
      'adult',
    ];
    for (const key of keys) {
      cy.get(`#request-destination-${key}`).should('be.visible');
    }
    const backendOptions: Record<string, string[]> = {
      movie: ['radarr:1', 'radarr:2'],
      movie4k: ['radarr:3'],
      tv: ['sonarr:1'],
      tv4k: ['sonarr:2'],
      music: ['lidarr:1', 'aurral:1', 'droppedneedle:1'],
      ebook: ['readarr:1', 'readarr:2'],
      audiobook: ['readarr:2'],
      comic: ['mylar:1', 'kapowarr:1', 'backissue:1'],
      magazine: ['lazylibrarian:1'],
      sports: ['sportarr:1'],
      adult: ['whisparr:1'],
    };
    for (const [key, values] of Object.entries(backendOptions)) {
      for (const value of values) {
        cy.get(`#request-destination-${key} option[value="${value}"]`).should(
          'exist'
        );
      }
    }

    cy.contains('label', 'Default Request Destinations').scrollIntoView({
      offset: { top: -100, left: 0 },
    });
    cy.screenshot('request-destination-defaults-desktop-top', {
      capture: 'viewport',
    });
    cy.scrollTo('bottom');
    cy.screenshot('request-destination-defaults-desktop-bottom', {
      capture: 'viewport',
    });

    cy.viewport(390, 844);
    cy.contains('label', 'Default Request Destinations').scrollIntoView({
      offset: { top: -100, left: 0 },
    });
    cy.screenshot('request-destination-defaults-mobile-top', {
      capture: 'viewport',
    });
    cy.scrollTo('bottom');
    cy.screenshot('request-destination-defaults-mobile-bottom', {
      capture: 'viewport',
    });

    cy.get('#request-destination-movie').select('radarr:2');
    cy.get('#request-destination-ebook').select('readarr:2');
    cy.get('#request-destination-audiobook').select('readarr:2');

    cy.contains('button', 'Save Changes').click();
    cy.wait('@saveUserSettings').then(({ request, response }) => {
      expect(response?.statusCode).to.eq(200);
      expect(request.body.requestDestinationDefaults).to.deep.equal({
        movie: { serviceType: 'radarr', serverId: 2 },
        ebook: { serviceType: 'readarr', serverId: 2 },
        audiobook: { serviceType: 'readarr', serverId: 2 },
      });
    });
  });
});
