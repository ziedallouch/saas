// The tour, in order. Each portal is recorded in its own browser context (they share one Keycloak
// session, so one context per portal keeps the two identities apart).
// Step kinds: { say } caption only · { menu: 'Label' } click a sidebar entry · { click: 'text' } click a
// visible button/link/row · { goto: '/path' } direct navigation (fallback when there is nothing to click).
// Every step may carry `say` (caption shown before acting) and `hold` (ms to stay on the result, default 2500).
// Read-only on purpose: no Save/Delete/Submit is ever clicked, so recording never changes the dev database.

export const portals = [
    {
        name: 'Portail plateforme (équipe SaaS)',
        url: 'http://localhost:4200',
        userEnv: 'DEMO_STAFF_USER', passEnv: 'DEMO_STAFF_PASSWORD', defaultUser: 'superadmin',
        steps: [
            { say: "Portail plateforme : c'est ici que l'équipe SaaS gère les clients (tenants), les packs et le personnel.", hold: 4000 },
            { menu: 'Tenants', say: 'Liste des tenants : chaque client a son statut et son mode d’isolation (base partagée ou dédiée).' },
            { click: 'Acme', say: "Ouvrir un tenant pour voir son abonnement : pack, version et modules activés.", hold: 4000 },
            { menu: 'Packs', say: 'Les packs regroupent les modules vendus (ex. RH : employés, congés, présence) avec leur prix.' },
            { menu: 'New tenant', say: "Création d'un tenant : nom, pack, et choix base partagée ou base dédiée. (On ne valide pas ici.)", hold: 4000 },
            { menu: 'Staff', say: "Le personnel de la plateforme et ses rôles (super-admin, support, pricing…)." }
        ]
    },
    {
        name: 'Portail client (tenant Acme)',
        url: 'http://localhost:4201',
        userEnv: 'DEMO_TENANT_USER', passEnv: 'DEMO_TENANT_PASSWORD', defaultUser: 'acme-admin',
        steps: [
            { say: "Portail client : l'espace de travail d'un tenant. Le menu n'affiche que les modules de son pack.", hold: 4000 },
            { menu: 'My subscription', say: 'Mon abonnement : le pack souscrit et les fonctionnalités incluses.' },
            { menu: 'Employees', say: 'RH › Employés : la fiche de chaque employé, son département et son contrat.' },
            { menu: 'Departments', say: 'RH › Départements : l’organisation, utilisée aussi pour la portée « département » des rôles.' },
            { menu: 'Leave', say: 'RH › Congés : mes demandes, celles à décider, et l’historique complet.' },
            { menu: 'Mission orders', say: 'RH › Ordres de mission : demandes de déplacement et frais associés.' },
            { menu: 'Attendance', say: 'RH › Présence : pointages personnels et vue d’équipe.' },
            { menu: 'Planning', say: 'RH › Planning : horaires de travail et jours fériés.' },
            { menu: 'Time report', say: 'RH › Rapport de temps : synthèse par semaine ou par mois.' },
            { menu: 'My approvals', say: 'Mes validations : la boîte de réception des circuits d’approbation.' },
            { menu: 'Users', say: 'Administration › Utilisateurs : les comptes du tenant et leurs rôles.' },
            { menu: 'Roles', say: 'Administration › Rôles : permissions et portée (soi-même, département, tout le tenant).' },
            { menu: 'Workflows', say: "Administration › Workflows : les circuits de validation par type de document.", hold: 4000 },
            { say: 'Fin de la visite. Chaque tenant ne voit que ses propres données (Row-Level Security dans Postgres).', hold: 4000 }
        ]
    }
];
