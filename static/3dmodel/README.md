# Modèle 3D du tardigrade

Ce dossier regroupe tout ce qui concerne le viewer 3D du site : le modèle, la
scène Three.js qui l'affiche et la bibliothèque Three.js utilisée.

```
static/3dmodel/
├── water_bear.glb        modèle 3D + texture intégrée (21 Mo)
├── scene.js              création de la scène, cadrage, vues et contrôles
├── vendor/three/         Three.js 0.159.0 + addons (controls, loaders, utils)
└── README.md             ce fichier
```

Il est servi par Django sous `/static/3dmodel/…` (voir `tardigradesite/urls.py`).

## Origine des données

Le modèle vient de Sketchfab :

- **Titre :** « Water Bear »
- **Auteur :** oneillbeck — https://sketchfab.com/oneillbeck
- **Page d'origine :** https://sketchfab.com/3d-models/water-bear-6e0ecc9d43ad4cf9a17efab2900f72ee
- **Licence :** Creative Commons Attribution 4.0 International (CC BY 4.0) —
  https://creativecommons.org/licenses/by/4.0/

Le fichier `water_bear.glb` est une conversion du modèle de Sketchfab au format
glTF binaire (`.glb`) : géométrie, matériaux et texture sont dans un seul
fichier, ce qui évite des requêtes supplémentaires. Il n'a pas été retouché
depuis l'export ; l'orientation et l'échelle sont corrigées dans le code
(voir plus bas), pas dans le fichier.

**L'attribution est obligatoire** avec cette licence. Elle est affichée dans le
site, panneau « Source & scope » (`static/index.html`) :

> « Water Bear » by oneillbeck on Sketchfab, licensed under CC Attribution 4.0
> International.

Si le modèle est remplacé, il faut mettre à jour ce panneau ainsi que ce README.

## À quoi sert le modèle

Le tardigrade est le sujet central de la page d'accueil `static/index.html`. Il
sert de repère anatomique pour explorer les protéines de résistance du
tardigrade :

- on peut tourner autour (glisser), zoomer (molette), choisir quatre vues
  (¾, face, côté, dos), activer la rotation automatique ou réinitialiser ;
- le bouton **Water bear / Proteins** masque le modèle et active une couche
  protéines, encore vide, réservée à une future visualisation ;
- la recherche de protéines ouvre une fiche à côté du modèle.

Le modèle n'est jamais découpé en parties sélectionnables : le catalogue de
pièces de l'ancienne version a été supprimé.

## Comment il est chargé

1. `static/index.html` déclare un **import map** qui fait pointer `three` et
   `three/addons/` vers `vendor/three/`. Aucun CDN, aucun bundler.
2. `static/js/main.js` importe `GLTFLoader` et `createTardigradeScene` depuis
   ce dossier, puis charge `/static/3dmodel/water_bear.glb`.
3. `scene.js` construit le rendu WebGL, ajoute les lumières et le sol, pose le
   modèle et expose une petite API à `main.js` :
   `setModel`, `setTardigradeVisible`, `setView`, `setRotate`, `reset`.

Le fichier GLB est servi comme un fichier statique classique ; il n'y a aucune
conversion côté serveur.

## Les addons Three.js (`vendor/three/addons/`)

Les addons sont des modules séparés du cœur de Three.js. Ils sont rangés par
famille et importés avec le préfixe `three/addons/`, résolu par l'import map de
`static/index.html` :

```
addons/
├── controls/OrbitControls.js      29 Ko
├── loaders/GLTFLoader.js         106 Ko
└── utils/BufferGeometryUtils.js   31 Ko
```

### `controls/OrbitControls.js`

Transforme les gestes de l'utilisateur en mouvements de caméra autour d'un
point cible : glisser pour tourner, molette / pincement pour zoomer (dolly),
clic droit ou deux doigts pour déplacer (pan).

Utilisé dans `scene.js` :

```js
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;   // inertie après le geste
controls.minDistance = 0.3;      // limites de zoom
controls.maxDistance = 40;
controls.target.set(0, 0.55, 0); // point regardé
```

Il faut appeler `controls.update()` à chaque image (fait dans `animate()`),
sinon l'inertie ne s'applique pas. C'est aussi lui qui porte la rotation
automatique (`autoRotate`) et la vitesse de rotation du bouton ⟳. Sans lui, la
caméra resterait fixe malgré la souris.

### `loaders/GLTFLoader.js`

Lit un fichier glTF (`.gltf` + ressources externes) ou glTF binaire (`.glb`)
et le transforme en objets Three.js : maillages, matériaux, textures, groupes
et éventuelles animations.

Utilisé dans `main.js` :

```js
const gltf = await new GLTFLoader().loadAsync('/static/3dmodel/water_bear.glb');
scene.setModel(gltf.scene); // gltf.scene est le groupe racine du modèle
```

Le chargeur gère aussi les extensions glTF (DRACO, KTX2, meshopt…) via des
plugins facultatifs ; ce modèle-ci n'en a pas besoin, donc aucun plugin n'est
configuré. Il télécharge le fichier en une requête HTTP, d'où le message
« Loading the 3D model… » affiché pendant 21 Mo de transfert.

### `utils/BufferGeometryUtils.js`

Boîte à outils pour manipuler les géométries : fusion de maillages
(`mergeGeometries`), copie d'attributs et conversion de modes de dessin.

Il n'est **pas** importé directement par le site. C'est `GLTFLoader.js` qui
l'utilise :

```js
import { toTrianglesDrawMode } from '../utils/BufferGeometryUtils.js';
```

Cette fonction convertit les primitives glTF en bandes (`TRIANGLE_STRIP`) ou en
éventails (`TRIANGLE_FAN`) en listes de triangles, seul mode de dessin encore
pris en charge par le rendu Three.js utilisé ici. Le fichier est donc une
dépendance de `GLTFLoader` : le supprimer casse le chargement du modèle, même
s'il n'apparaît nulle part dans le code du site.

> Les trois addons et `three.module.js` doivent rester dans la même version
> (0.159.0). Mettre à jour un seul fichier peut produire des erreurs
> d'import ou de comportement.

## Réglages utiles

- **Taille à l'écran :** `MODEL_HEIGHT` dans `scene.js` (3.2 unités de scène).
  Le modèle est redimensionné pour tenir dans cette hauteur, quelle que soit
  sa taille d'origine.
- **Orientation :** `setModel()` compense la rotation racine du GLB puis couche
  le modèle sur le sol, centré sur l'origine.
- **Cadrage :** la caméra se place à la distance qui contient le modèle, même
  après un redimensionnement de la fenêtre.
- **Couleurs et lumières :** constantes `BACKGROUND` et `GROUND_COLOR`, plus
  les `HemisphereLight` / `DirectionalLight` dans `scene.js`.

Après modification de `scene.js` ou remplacement du GLB, rechargez la page :
le navigateur ne met en cache que le temps d'un rechargement en développement.

## Licence du code

`scene.js` et ce dossier font partie du code de l'application (licence MIT,
voir `LICENSE` à la racine). Cette licence ne couvre pas le modèle 3D, qui
reste sous CC BY 4.0 avec attribution à oneillbeck.

Three.js et ses addons sont sous licence MIT — voir
`vendor/three/three.module.js` et les en-têtes des fichiers d'addons.
