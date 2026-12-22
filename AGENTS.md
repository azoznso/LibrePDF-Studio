# Consignes de développement LibrePDF Studio

- Communiquer en français avec le mainteneur.
- Lire PROJECT_CONTEXT.md, ROADMAP.md et CHANGELOG.md avant toute évolution. Examiner le code réel : la documentation historique ne garantit pas que chaque fonctionnalité fonctionne.
- Préserver les fonctionnalités existantes et limiter les modifications au périmètre demandé.
- Maintenir la PWA installable sur Windows via Edge/Chrome, sans Python, et compatible avec les navigateurs mobiles. Préserver le fonctionnement local des PDF et le mode hors connexion.
- Conserver les chemins relatifs et toute l’arborescence vendor ; ne pas remplacer les dépendances sans justification.
- Préserver les signatures mémorisées, sessions, annotations, historique annuler/rétablir et association PDF.
- Ne pas transmettre les PDF, signatures ou données personnelles à un serveur sans accord explicite.
- Pour chaque modification, vérifier la syntaxe, tester les régressions pertinentes, actualiser le cache du service worker si nécessaire et documenter les tests réellement effectués et les limites.
- Préférer une branche dédiée et une pull request ; ne pas fusionner automatiquement sans accord. Ne jamais écraser des modifications concurrentes.
- Mettre à jour CHANGELOG.md et ROADMAP.md selon les résultats. Ne pas inventer de licence : elle reste à choisir, en respectant celles des dépendances.
