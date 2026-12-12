// The videos, in order; one .webm each in out/<file>.webm. Each video runs as one account (both portals share
// one Keycloak session, so each account gets its own browser context and its own saved sign-in).
//
// Step kinds (every step may also carry `say`: a French caption shown before acting, and `hold`: ms to stay after):
//   { title, sub }             full-screen title card
//   { menu: 'Label' }          sidebar entry
//   { click: 'text' }          visible text or a button's aria-label (substring; `exact: true` for exact; `last: true`)
//   { button: 'Name' }         a button by its accessible name
//   { fill: f, value }         type into a field; f = '#css-id', label, placeholder or aria-label (date inputs: YYYY-MM-DD)
//   { select: f, option }      PrimeNG select: f = '#inputId' or aria-label; option = text, index, or an array (multiselect)
//   { goto: '/path' } · { waitFor: 'text' } · { press: 'Escape' }
// Values may use {stamp} (unique per run, e.g. 12122047) and {password} (random per run, never stored).
//
// Videos 01–02 are read-only. 03–06 create demo data named "Démo …{stamp}" in the dev database, on purpose
// (agreed with the owner): tenants, staff/tenant users, a role, a workflow, a department, an employee, requests.
// They never change existing data: no assignment, pack, or existing record is edited.

export const accounts = {
    staff: { url: 'http://localhost:4200', user: 'superadmin' },
    tenant: { url: 'http://localhost:4201', user: 'acme-admin' }
};

export const videos = [
    {
        file: '01-plateforme', account: 'staff', steps: [
            { say: "Portail plateforme : c'est ici que l'équipe SaaS gère les clients (tenants), les packs et le personnel.", hold: 4000 },
            { menu: 'Tenants', say: 'Liste des tenants : chaque client a son statut et son mode d’isolation (base partagée ou dédiée).' },
            { click: 'Acme', say: "Ouvrir un tenant pour voir son abonnement : pack, version et modules activés.", hold: 4000 },
            { menu: 'Packs', say: 'Les packs regroupent les modules vendus (ex. RH : employés, congés, présence) avec leur prix.' },
            { menu: 'New tenant', say: "Création d'un tenant : nom, pack, et choix base partagée ou base dédiée. (On ne valide pas ici.)", hold: 4000 },
            { menu: 'Staff', say: "Le personnel de la plateforme et ses rôles (super-admin, support, pricing…)." }
        ]
    },
    {
        file: '02-client', account: 'tenant', steps: [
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
    },

    // ───────────────────────────── 03 · Tenants & abonnements (staff portal)
    {
        file: '03-tenants-abonnements', account: 'staff', steps: [
            { title: 'Tenants & abonnements', sub: 'Portail plateforme — superadmin\nBase partagée ou dédiée · packs et versions · premier administrateur' },
            { say: "L'accueil résume le parc : nombre de tenants, actifs, suspendus, et packs en vente.", hold: 3500 },
            { menu: 'Tenants', say: 'Un tenant = une entreprise cliente. Ses données sont isolées de celles des autres.', hold: 3000 },
            { click: 'Database pending', say: 'Filtre par statut. « Database pending » : un tenant dédié dont la base n’est pas encore construite.', hold: 3500 },
            { click: 'All (', say: 'Retour à tous les tenants.', hold: 1500 },
            { fill: 'Name or id', value: 'Acme (dev)', say: 'La recherche porte sur le nom ou l’identifiant.' },
            { click: 'Open Acme (dev)', say: 'Ouvrons le tenant Acme.', hold: 2000 },
            { say: "Carte « Subscription » : le pack souscrit (code et version), le prix et la période en cours.", hold: 4500 },
            { say: "Changer de pack calcule un prorata. Le super-admin peut aussi créer ici l’administrateur du tenant.", hold: 4500 },

            { title: 'Les packs', sub: 'Un pack = un ensemble de fonctionnalités vendues\nOn modifie un brouillon, puis on le publie' },
            { menu: 'Packs', say: 'À gauche les packs, avec leur dernière version (vN). À droite le détail du pack choisi.', hold: 3000 },
            { fill: 'Name or code', value: 'Dev HR', say: 'Recherchons le pack RH de développement.' },
            { click: 'Dev HR', say: 'Les fonctionnalités sont groupées par module. Une version publiée ne change plus.', hold: 4500 },
            { say: "Pour la modifier : « New draft », cocher les fonctionnalités, puis « Publish ». Seule la dernière version publiée est en vente.", hold: 5000 },

            { title: 'Créer un tenant en base partagée', sub: 'Le client est actif immédiatement\nSon premier administrateur est créé dans la foulée' },
            { menu: 'New tenant', say: 'Un seul formulaire : le tenant, son abonnement et son premier administrateur.', hold: 2500 },
            { fill: '#nt-name', value: 'Démo vidéo partagée {stamp}', say: "Nom de l'entreprise." },
            { select: '#nt-pack', option: 'Dev HR', say: 'Le pack : seules les versions publiées sont proposées.' },
            { click: 'Shared', exact: true, say: '« Shared » : les données vivent dans la base commune, isolées par la Row-Level Security de Postgres.', hold: 3500 },
            { fill: '#nt-email', value: 'admin.{stamp}@demo-partagee.local', say: "L'e-mail du premier administrateur du client." },
            { say: 'À droite, « What happens » détaille les étapes : tenant créé, abonnement démarré, administrateur invité.', hold: 4000 },
            { button: 'Create tenant', say: 'Création…', hold: 1000 },
            { waitFor: 'is ready', say: "Le tenant est prêt et actif. Keycloak envoie à l'administrateur un e-mail pour vérifier son adresse et choisir son mot de passe.", hold: 5500 },

            { title: 'Créer un tenant en base dédiée', sub: 'Une base Postgres propre au client\nConstruite par une commande de provisioning' },
            { button: 'Create another', say: 'Créons maintenant un tenant avec sa propre base.', hold: 1500 },
            { fill: '#nt-name', value: 'Démo vidéo dédiée {stamp}', say: "Nom de l'entreprise." },
            { select: '#nt-pack', option: 'Dev HR', say: 'Même pack.' },
            { click: 'Dedicated', exact: true, say: '« Dedicated » : le champ e-mail disparaît. L’administrateur sera créé plus tard, depuis la page du tenant.', hold: 5000 },
            { say: '« What happens » ajoute une étape : la base est construite par la commande npm run tenant:provision-dbs.', hold: 4500 },
            { button: 'Create tenant', say: 'Création…', hold: 1000 },
            { waitFor: 'database pending', say: 'Tenant créé, statut « Database pending » : ses utilisateurs ne peuvent pas encore se connecter.', hold: 4500 },
            { button: 'Open tenant', say: 'La page du tenant montre le statut et l’étiquette « Dedicated ».', hold: 3000 },
            { say: "Le provisioning crée la base, ses schémas et droits, la migre, copie le catalogue, puis passe le tenant en « Active ».", hold: 5500 },
            { say: 'Une fois actif, la carte « Create admin user » apparaît ici pour créer son administrateur.', hold: 4500 },

            { title: 'Le personnel de la plateforme', sub: 'Qui peut se connecter à ce portail, et avec quels droits' },
            { menu: 'Staff', say: 'Chaque membre a un ou plusieurs rôles : Super admin, Product admin, Pricing admin, Support.', hold: 3500 },
            { button: 'New staff user', say: 'Ajoutons un membre du support.', hold: 1500 },
            { fill: '#stf-first', value: 'Démo', say: 'Prénom, nom, e-mail…' },
            { fill: '#stf-last', value: 'Support {stamp}' },
            { fill: '#stf-email', value: 'support.{stamp}@demo.local' },
            { fill: '#stf-pass input, input#stf-pass', value: '{password}', say: 'Un mot de passe temporaire : il devra le changer à sa première connexion.' },
            { click: 'label[for="stf-role-support"]', say: 'Rôle « Support » : consultation des tenants, sans modification.', hold: 2500 },
            { button: 'Create', say: 'Création du compte.', hold: 1000 },
            { waitFor: 'Staff user created', say: 'Le compte est créé dans Keycloak avec ses rôles.', hold: 4000 }
        ]
    },

    // ───────────────────────────── 04 · Utilisateurs & rôles (tenant portal)
    {
        file: '04-utilisateurs-roles', account: 'tenant', steps: [
            { title: 'Utilisateurs & rôles', sub: 'Portail client — administrateur du tenant Acme\nComptes · rôles · permissions · portée' },
            { menu: 'Users', say: "Les comptes du tenant. Chaque rôle s'affiche avec sa portée : Self, Department ou Whole tenant.", hold: 4000 },
            { button: 'New user', say: 'Ajoutons un utilisateur.', hold: 1500 },
            { fill: '#usr-first', value: 'Démo', say: 'Prénom, nom et e-mail.' },
            { fill: '#usr-last', value: 'Vidéo {stamp}' },
            { fill: '#usr-email', value: 'demo.{stamp}@acme.local' },
            { fill: '#usr-pass input, input#usr-pass', value: '{password}', say: "Mot de passe temporaire : Keycloak lui demandera d'en choisir un nouveau à la première connexion." },
            { button: 'Create', say: 'Le compte est créé dans le groupe Keycloak du tenant.', hold: 1000 },
            { waitFor: 'User created', say: 'Utilisateur créé. Il n’a encore aucun rôle : il ne voit donc aucune donnée RH.', hold: 3500 },
            { fill: 'Search users', value: '{stamp}', say: 'Retrouvons-le…' },
            { click: 'Roles of Démo', say: "Le bouton bouclier attribue des rôles.", hold: 2000 },
            { button: 'Add role', say: 'Chaque ligne = un rôle + une portée.' },
            { select: '[id^="as-role-"]', last: true, option: 'HR Employee', say: 'Rôle « HR Employee » : demander ses congés, ses missions, pointer.' },
            { select: '[id^="as-scope-"]', last: true, option: 'Self', say: 'Portée « Self » : il ne voit que ses propres données. « Department » : son département et ceux en dessous. « Whole tenant » : tout.', hold: 5000 },
            { button: 'Save', say: 'Enregistrer.', hold: 1000 },
            { waitFor: 'Roles saved', say: 'Rôles enregistrés.', hold: 2500 },

            { title: 'Les rôles', sub: 'Système (fournis par les modules, en lecture seule)\nou personnalisés (construits par l’administrateur)' },
            { menu: 'Roles', say: 'Les rôles « System » viennent des modules (HR Manager, HR Employee). Les « Custom » sont les vôtres.', hold: 4000 },
            { click: 'View HR Manager', say: 'Un rôle = une liste de permissions, comme hr.leave.approve (valider des congés).', hold: 4500 },
            { close: true, hold: 800 },
            { button: 'New role', say: 'Créons un rôle personnalisé.', hold: 1500 },
            { fill: '#role-name', value: 'Démo valideur congés {stamp}', say: 'Son nom…' },
            { click: 'hr.leave.read', exact: true, say: 'Lire les congés…' },
            { click: 'hr.leave.approve', exact: true, say: '…et les valider.' },
            { button: 'Save', say: 'Enregistrer.', hold: 1000 },
            { waitFor: 'Saved', say: 'Le rôle peut maintenant être attribué à un utilisateur, avec la portée de son choix.', hold: 4000 },
            { say: "La portée est choisie à l'attribution, pas sur le rôle : le même rôle peut valoir pour un département chez l'un, pour tout le tenant chez l'autre.", hold: 6000 }
        ]
    },

    // ───────────────────────────── 05 · Workflows (tenant portal)
    {
        file: '05-workflows', account: 'tenant', steps: [
            { title: 'Workflows de validation', sub: 'Qui valide une demande de congé ou un ordre de mission,\net dans quel ordre' },
            { menu: 'Workflows', say: 'Chaque type de document (congé, mission) a ses circuits. Le statut indique la version publiée.', hold: 4000 },
            { button: 'New workflow', say: 'Créons un circuit à deux niveaux.', hold: 1500 },
            { fill: '#wf-new-name', value: 'Démo 2 niveaux {stamp}', say: 'Son nom…' },
            { select: '#wf-new-type', option: 'Leave request', say: '…et le document concerné : la demande de congé. Il part d’une copie du circuit par défaut.', hold: 3000 },
            { button: 'Create', say: "Ouverture de l'éditeur.", hold: 1500 },
            { say: "L'éditeur : une carte par niveau. Le premier est le niveau d'entrée.", hold: 3500 },
            { say: "Les valideurs d'un niveau : le manager direct, le manager du département, les détenteurs d'une permission, des rôles ou des employés précis.", hold: 5500 },
            { click: "The manager of the requester's department", say: "Niveau 1 : le manager du département du demandeur (le demandeur est toujours exclu).", hold: 3000 },
            { say: "Les « états » sont les boutons que voit le valideur : Approved, Refused, To correct. Chacun dit où va la demande ensuite.", hold: 5500 },
            { button: 'Add level', say: 'Ajoutons un second niveau.', hold: 1500 },
            { fill: '[id$="-name"][id^="lv"]', last: true, value: 'Validation RH', say: 'Nommé « Validation RH »…' },
            { click: 'Anyone holding the approve permission', last: true, say: '…validé par toute personne ayant la permission de validation.', hold: 3000 },
            { select: 'Goes to', option: 'Level 2', say: "Au niveau 1, « Approved » envoie maintenant au niveau 2 au lieu d'approuver directement.", hold: 3500 },
            { say: "En bas, les réglages : que faire si le demandeur est seul valideur, après une correction, ou si personne n'est éligible.", hold: 5000 },
            { button: 'Publish', say: 'Publier : les nouvelles demandes utiliseront cette version ; celles en cours gardent la leur.', hold: 1000 },
            { waitFor: 'published', say: 'Version publiée.', hold: 3500 },
            { button: 'Back to workflows', hold: 1500 },
            { click: 'Assignments', exact: true, say: "« Assignments » : quel circuit publié s'applique à chaque département. « Inherit » reprend celui du parent.", hold: 5500 },
            { click: 'Stuck requests', exact: true, say: "« Stuck requests » : les demandes sans valideur éligible, que l'admin peut renvoyer, déplacer ou annuler.", hold: 5000 },

            { title: 'Une demande traverse le circuit', sub: 'Demande de congé → niveaux de validation → décision' },
            { menu: 'Leave', say: 'En haut, les soldes de congés. Créons une demande pour une employée.', hold: 3000 },
            { button: 'Request leave', hold: 1500 },
            { select: '#lv-emp', option: 'zied', say: "L'administrateur dépose une demande pour un employé (zied). Sa manager, Amira, devra la valider." },
            { select: '#lv-type', option: 'Annual leave', say: 'Type : congé annuel.' },
            { fill: '#lv-start', value: '{day+0}', say: 'Du lundi au mercredi : le nombre de jours ouvrés est calculé.' },
            { fill: '#lv-end', value: '{day+2}', hold: 2500 },
            { fill: '#lv-reason', value: 'Démo vidéo {stamp}' },
            { button: 'Send request', say: 'Envoi : le moteur fige la version publiée du circuit et calcule les valideurs.', hold: 1000 },
            { waitFor: 'Request sent', say: 'Demande envoyée.', hold: 2500 },
            { click: 'All', exact: true, say: "Le statut affiche le niveau en cours. L'icône historique montre chaque étape.", hold: 4500 },
            { menu: 'My approvals', say: "Chez chaque valideur, la demande arrive dans « Mes validations ». Le lien ouvre la page Congés sur « To decide ».", hold: 5000 },
            { say: "Le valideur clique « Decide », choisit un état (Approved, Refused*, To correct*) ; * = commentaire obligatoire.", hold: 5500 }
        ]
    },

    // ───────────────────────────── 06 · Module RH (tenant portal)
    {
        file: '06-module-rh', account: 'tenant', steps: [
            { title: 'Module Ressources humaines', sub: 'Départements · employés · contrats · missions\nprésence · planning · rapport de temps' },
            { menu: 'Departments', say: 'Les départements forment un arbre (colonne Path). Ils servent à la portée des rôles et au routage des validations.', hold: 4000 },
            { button: 'New', say: 'Créons un département.', hold: 1200 },
            { fill: '#dep-name', value: 'Démo vidéo {stamp}' },
            { select: '#dep-parent', option: 'Engineering', say: 'Rattaché sous « Engineering ».' },
            { say: 'Son manager confirmera le planning de la semaine et peut être valideur dans les workflows.', hold: 3500 },
            { button: 'Save', hold: 1000 },
            { waitFor: 'Saved', hold: 2000 },

            { menu: 'Employees', say: "Les employés : poste, département, manager, date d'embauche. Export CSV possible.", hold: 3500 },
            { button: 'New', say: 'Nouvel employé.', hold: 1200 },
            { fill: '#emp-first', value: 'Sarra' },
            { fill: '#emp-last', value: 'Démo {stamp}' },
            { fill: '#emp-email', value: 'sarra.{stamp}@acme.local' },
            { fill: '#emp-title', value: 'Développeuse' },
            { fill: '#emp-hire', value: '2026-12-01', say: "Date d'embauche." },
            { select: '#emp-dep', option: 'Démo vidéo {stamp}', say: 'Son département.' },
            { say: '« User account » relie la fiche RH à un compte de connexion, pour qu’elle pointe et dépose ses demandes.', hold: 4500 },
            { button: 'Save', hold: 1000 },
            { waitFor: 'Saved', hold: 2000 },
            { click: 'Contracts of Sarra', say: 'Ses contrats : CDI, CDD, stage ou freelance.', hold: 2000 },
            { select: '#ct-type', option: 'Permanent' },
            { fill: '#ct-start', value: '2026-12-01' },
            { button: 'Add contract', hold: 1000 },
            { waitFor: 'Contract added', hold: 2000 },
            { close: true, hold: 800 },

            { menu: 'Leave', say: 'Congés : soldes en haut ; vues « Mine », « To decide », « All ».', hold: 3500 },
            { button: 'Leave types', say: 'Les types de congé : payé ou non, et nombre de jours par an (le solde).', hold: 4000 },
            { close: true, hold: 800 },

            { menu: 'Mission orders', say: 'Ordres de mission : déplacement, transport et frais estimés, validés par workflow.', hold: 3000 },
            { button: 'New mission order', hold: 1500 },
            { select: '#mo-emp', option: 'zied', say: 'Pour un employé…' },
            { fill: '#mo-dest', value: 'Usine de Sfax', say: 'Destination et dates.' },
            { fill: '#mo-start', value: '{day+7}' },
            { fill: '#mo-end', value: '{day+8}' },
            { select: '#mo-transport', option: 'Train', say: 'Moyen de transport.' },
            { fill: '#mo-costTransport', value: '120', say: 'Frais estimés : le total se calcule en direct.' },
            { fill: '#mo-costMeals', value: '60' },
            { fill: '#mo-purpose', value: 'Démo vidéo {stamp} — audit qualité' },
            { button: 'Send for approval', say: 'Envoi dans le circuit de validation des missions.', hold: 1000 },
            { waitFor: 'Mission sent for approval', hold: 2500 },

            { menu: 'Attendance', say: 'Présence : « Clock in / Clock out » pour pointer. Le manager voit l’équipe et corrige les pointages.', hold: 4500 },
            { click: 'Team', exact: true, say: 'Vue équipe, groupée par jour et par personne.', hold: 3000 },
            { click: 'Settings', exact: true, say: 'Réglages : fuseau horaire, géolocalisation obligatoire, tolérance de retard.', hold: 4000 },
            { close: true, hold: 800 },

            { menu: 'Planning', say: 'Planning de la semaine par département. Chaque case = les heures prévues d’un jour.', hold: 4000 },
            { button: 'Patterns', say: 'Les modèles horaires (ex. 40 h, 8h-12h / 13h-17h) s’attribuent aux employés.', hold: 4500 },
            { close: true, hold: 800 },
            { button: 'Holidays', say: 'Les jours fériés de l’année ne sont pas planifiés.', hold: 3500 },
            { close: true, hold: 800 },
            { say: 'Le manager « confirme la semaine » une fois le planning prêt.', hold: 3000 },

            { menu: 'Time report', say: 'Rapport de temps : prévu vs travaillé, heures sup, retards, départs anticipés, absences, congés.', hold: 4500 },
            { click: 'Month', exact: true, say: 'Par semaine ou par mois. Cliquer un nom ouvre le détail jour par jour.', hold: 4000 },
            { say: 'Fin. Tout est filtré par tenant et par la portée de vos rôles.', hold: 3500 }
        ]
    }
];
