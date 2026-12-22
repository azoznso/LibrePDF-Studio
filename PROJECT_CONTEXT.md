# Contexte transmis à Codex

## Objectif
Développer un éditeur PDF gratuit, installable et évolutif. Le mainteneur utilise Windows et souhaite éviter les installations Python et les alertes liées aux exécutables non signés. La distribution a évolué d’Electron portable vers une PWA hébergée sur GitHub Pages.

## Dépôt et état connu
https://github.com/azoznso/LibrePDF-Studio — dépôt public, branche main.
https://azoznso.github.io/LibrePDF-Studio/ — application.
V5.1 présente dans le dépôt lors de la dernière vérification. Fichiers principaux : app.js, index.html, style.css, manifest.webmanifest, sw.js, pwa.js, modules JavaScript et vendor/. Le connecteur ChatGPT a pu lire le code mais une tentative d’écriture a reçu HTTP 403 ; aucune modification de zoom n’a été publiée par cette tentative.

## Décisions et besoins historiques
- Signature : mémoriser une seule signature par défaut, nom associé, la proposer automatiquement.
- Sessions : plusieurs PDF, affichage côte à côte, recherche dans tous les PDF de la session.
- Propriétés : X/Y, largeur/hauteur, rotation, verrouillage proportions et objet, ordre de superposition, copie des propriétés.
- Clavier : flèches pour déplacement, Ctrl+flèches pour précision, Maj+flèches pour étirement. Un problème de verrouillage des proportions sur les formes a été signalé.
- OCR : PaddleOCR souhaité pour Electron, mais bouton grisé et installation native problématique. Tesseract français/anglais fourni pour le web.
- PWA : installation bureau, hors connexion, pas de Python pour l’utilisateur. V5.1 : association PDF Windows via File Handling API.

## Demande actuelle à traiter
« Gérer le zoom à deux doigts sur le document PDF et non pas l’ensemble, pour la partie téléphone. »
Le mainteneur accepte l’interface mobile actuelle hors problème de zoom. Ne pas refaire toute l’interface.
Le code observé comporte changeZoom(z, anchor), render(anchor), zoomWithWheel, une zone #scroll, #paper et un canvas overlay. Le zoom existant est borné entre .25 et 3 ; render ajuste le défilement à partir de l’ancre. Le canvas overlay utilise touch-action:none et des gestionnaires pointerdown/move/up/cancel pour l’édition. Réutiliser ces mécanismes après inspection de la branche actuelle. Concevoir une gestion multitouch qui ne déclenche pas d’édition accidentelle et conserve les interactions à un doigt. Tester sur appareil réel si possible, sinon préciser les limites.

## Limites du contexte
Ce document synthétise les échanges disponibles, pas leur transcription exhaustive. Les demandes historiques ne constituent pas une preuve d’implémentation. Vérifier le dépôt et les tests avant de déclarer une fonction terminée. Aucun renseignement personnel privé ne doit être ajouté au dépôt public.
