# LibrePDF Studio

Éditeur PDF gratuit conçu pour fonctionner localement dans le navigateur, sous forme de PWA installable.

Application : https://azoznso.github.io/LibrePDF-Studio/

## Utilisation
Ouvrir le site dans Edge ou Chrome pour installer la PWA sur Windows. Sur Android ou iPhone, utiliser l’installation ou l’ajout à l’écran d’accueil proposé par le navigateur. La compatibilité de chaque fonction mobile reste à tester.

## Fonctions et architecture
Lecture et édition PDF, annotations, signatures, sessions, recherche, OCR Tesseract français/anglais. HTML, CSS, JavaScript, PDF.js, PDF-lib et ressources locales dans vendor/. La V5.1 déclare la prise en charge des fichiers PDF par la PWA ; l’association Windows dépend du navigateur et des réglages système.

## Développement
Servir la racine du dépôt via HTTP local pour les tests ; HTTPS pour la publication GitHub Pages. Garder index.html à la racine et conserver les sous-dossiers. Aucun Python nécessaire pour les utilisateurs finaux. Lire AGENTS.md avant toute modification.

## Publication
GitHub Pages, branche main, racine du dépôt. Vérifier le déploiement et l’actualisation du service worker après chaque version.

## Licence
Projet destiné à être open source ; licence du projet à définir. Respecter les licences des bibliothèques tierces.
