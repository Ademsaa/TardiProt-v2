"""Vues du site : la page unique, les pages secondaires et l'API des protéines."""

import ipaddress
import json
import math
import os
import re
import tempfile
from threading import Lock

from django.http import Http404, HttpResponse, JsonResponse
from django.views.decorators.csrf import ensure_csrf_cookie
from django.views.decorators.http import require_GET, require_http_methods
import requests

from .settings import STATIC_DIR

# Nombre maximum de protéines renvoyées, pour garder la réponse légère.
MAX_RESULTS = 50
PROTEINS_FILE = STATIC_DIR / 'data' / 'proteins_data.json'
PROTEINS_LOCK = Lock()

# Pages secondaires ouvertes par le menu de gauche, servies telles quelles.
# Chacune a son propre HTML et son propre JS dans static/ :
#   explore_proteins -> static/pages/explore_proteins.html + static/js/explore_proteins.js
#   protein_details  -> static/pages/protein_details.html  + static/js/protein_details.js
#   stress           -> static/pages/stress.html
PAGES = ('explore_proteins', 'protein_details', 'stress', 'modif_base')


@require_GET
def index(request):
    """Renvoie static/index.html tel quel (pas de moteur de template)."""
    html = (STATIC_DIR / 'index.html').read_text(encoding='utf-8')
    return HttpResponse(html, content_type='text/html; charset=utf-8')


@require_GET
@ensure_csrf_cookie
def page(request, name):
    """Sert static/pages/<name>.html (Guide, Data, About, Proteins)."""
    if name not in PAGES:
        raise Http404('Unknown page')

    html = (STATIC_DIR / 'pages' / f'{name}.html').read_text(encoding='utf-8')
    return HttpResponse(html, content_type='text/html; charset=utf-8')


def read_proteins():
    with PROTEINS_FILE.open(encoding='utf-8') as file:
        return json.load(file)


def write_proteins(proteins):
    # Écriture atomique dans le même dossier : ne jamais laisser un JSON partiel.
    temp_name = None
    try:
        with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=PROTEINS_FILE.parent, delete=False) as file:
            temp_name = file.name
            json.dump(proteins, file, ensure_ascii=False, indent=2, allow_nan=False)
            file.write('\n')
        os.replace(temp_name, PROTEINS_FILE)
    finally:
        if temp_name and os.path.exists(temp_name):
            os.unlink(temp_name)


def is_local_request(request):
    try:
        return ipaddress.ip_address(request.META.get('REMOTE_ADDR', '')).is_loopback
    except ValueError:
        return False


def api_record(protein):
    # Le fichier utilise le nom comme identifiant unique ; ne pas modifier son schéma.
    return {**protein, 'id': protein['name'], 'pdb_code': protein.get('pdb_id', ''),
            'length': protein.get('length_aa'), 'disorder': protein.get('disorder_level', '')}


@require_GET
def import_protein_data(request):
    """Récupère les champs connus d'une protéine depuis UniProt ou le PDB."""
    source = request.GET.get('source', '')
    identifier = (request.GET.get('id') or '').strip().upper()
    if source == 'uniprot' and re.fullmatch(r'[A-Z0-9]{6,10}', identifier):
        url = f'https://rest.uniprot.org/uniprotkb/{identifier}.json'
    elif source == 'pdb' and re.fullmatch(r'[A-Z0-9]{4}', identifier):
        url = f'https://data.rcsb.org/rest/v1/core/entry/{identifier}'
    else:
        return JsonResponse({'error': 'Enter a valid UniProt or PDB identifier'}, status=400)

    try:
        response = requests.get(url, timeout=12)
        response.raise_for_status()
        record = response.json()
        if source == 'uniprot':
            protein_description = record.get('proteinDescription', {})
            recommended = protein_description.get('recommendedName', {})
            submitted = protein_description.get('submittedName') or []
            submitted_name = submitted[0] if submitted else {}
            full_name = (recommended.get('fullName') or submitted_name.get('fullName') or {}).get('value', '')
            genes = record.get('genes') or []
            gene_name = (genes[0].get('geneName') or {}).get('value', '') if genes else ''
            organism = (record.get('organism') or {}).get('scientificName', '')
            sequence_data = record.get('sequence') or {}
            comments = record.get('comments') or []
            function = next((comment for comment in comments if comment.get('commentType') == 'FUNCTION'), {})
            function_text = ' '.join(text.get('value', '') for text in function.get('texts', []))
            pdb_refs = [xref.get('id', '') for xref in record.get('uniProtKBCrossReferences', [])
                        if xref.get('database') == 'PDB']
            result = {
                'name': gene_name or full_name or record.get('primaryAccession', identifier),
                'full_name': f'{full_name} ({organism})' if full_name and organism else full_name or organism,
                'uniprot_id': record.get('primaryAccession', identifier),
                'pdb_id': pdb_refs[0] if pdb_refs else '',
                'length_aa': sequence_data.get('length'),
                'molecular_weight_kda': round(sequence_data['molWeight'] / 1000, 3)
                    if sequence_data.get('molWeight') else None,
                'sequence': sequence_data.get('value', ''),
                'description': function_text,
            }
        else:
            identifiers = record.get('rcsb_entry_container_identifiers') or {}
            entity_ids = identifiers.get('polymer_entity_ids') or []
            result = {
                'name': f'PDB {identifier}',
                'pdb_id': identifier,
                'structure_type': 'Experimental',
            }
            if entity_ids:
                entity_response = requests.get(
                    f'https://data.rcsb.org/rest/v1/core/polymer_entity/{identifier}/{entity_ids[0]}',
                    timeout=12,
                )
                entity_response.raise_for_status()
                entity = entity_response.json()
                polymer = entity.get('entity_poly') or {}
                entity_details = entity.get('rcsb_polymer_entity') or {}
                source_organisms = entity.get('rcsb_entity_source_organism') or []
                organism = source_organisms[0].get('ncbi_scientific_name', '') if source_organisms else ''
                references = (entity.get('rcsb_polymer_entity_container_identifiers') or {}).get(
                    'reference_sequence_identifiers', []
                )
                uniprot = next((ref.get('database_accession', '') for ref in references
                                if ref.get('database_name') == 'UniProt'), '')
                full_name = entity_details.get('pdbx_description', '')
                sequence = polymer.get('pdbx_seq_one_letter_code_can', '').replace('\n', '').replace(' ', '')
                weight = entity_details.get('formula_weight')
                result.update({
                    'name': full_name or f'PDB {identifier}',
                    'full_name': f'{full_name} ({organism})' if full_name and organism else full_name or organism,
                    'uniprot_id': uniprot,
                    'length_aa': len(sequence) if sequence else None,
                    'molecular_weight_kda': round(float(weight) / 1000, 3) if weight else None,
                    'sequence': sequence,
                })
        return JsonResponse({'results': result})
    except (requests.RequestException, ValueError, KeyError, IndexError, TypeError) as error:
        if isinstance(error, requests.HTTPError) and error.response is not None and error.response.status_code == 404:
            return JsonResponse({'error': f'{source.upper()} record not found'}, status=404)
        return JsonResponse({'error': f'Could not retrieve data from {source.upper()}'}, status=502)


@require_http_methods(['GET', 'POST'])
def proteins(request):
    """Recherche dans le JSON ou ajout d'une protéine."""
    if request.method == 'GET':
        query = (request.GET.get('q') or '').strip()
        protein_id = (request.GET.get('id') or '').strip()
        results = read_proteins()
        if protein_id:
            results = [p for p in results if p['name'] == protein_id]
        if query:
            term = query.casefold()
            results = [p for p in results if any(term in str(p.get(field, '')).casefold()
                       for field in ('name', 'uniprot_id', 'description'))]
        results = [api_record(p) for p in sorted(results, key=lambda p: p['name'].casefold())[:MAX_RESULTS]]
        return JsonResponse({'query': query, 'count': len(results), 'results': results})

    if not is_local_request(request):
        return JsonResponse({'error': 'Editing is only available from this machine'}, status=403)

    try:
        data = json.loads(request.body)
        if not isinstance(data, dict):
            raise ValueError('Expected a JSON object')
        fields = {}
        text_limits = {
            'name': 120, 'full_name': 240, 'family': 120, 'uniprot_id': 20,
            'pdb_id': 20, 'structure_type': 60, 'disorder_level': 60,
            'localization': 120, 'status': 60, 'sequence': None, 'description': None,
        }
        for field, maximum in text_limits.items():
            value = data.get(field, '')
            if not isinstance(value, str):
                raise ValueError(f'{field} must be text')
            fields[field] = value.strip()
            if maximum and len(fields[field]) > maximum:
                raise ValueError(f'{field} is too long')
        if not fields['name']:
            raise ValueError('Name is required')

        for field in ('length_aa', 'molecular_weight_kda', 'log2_fc', 'adj_p_value'):
            value = data.get(field, '')
            if value is None or value == '':
                fields[field] = None
                continue
            if isinstance(value, bool):
                raise ValueError(f'{field} must be a valid number')
            try:
                number = float(value)
            except (TypeError, ValueError):
                raise ValueError(f'{field} must be a valid number') from None
            if not math.isfinite(number):
                raise ValueError(f'{field} must be a valid number')
            if field in ('length_aa', 'molecular_weight_kda') and number < 0:
                raise ValueError(f'{field} must be non-negative')
            if field == 'length_aa' and not number.is_integer():
                raise ValueError('length_aa must be a whole number')
            if field == 'adj_p_value' and not 0 <= number <= 1:
                raise ValueError('adj_p_value must be between 0 and 1')
            fields[field] = int(number) if field == 'length_aa' else number

        conditions = data.get('active_conditions', [])
        if not isinstance(conditions, list) or any(not isinstance(item, str) for item in conditions):
            raise ValueError('active_conditions must be a list of text values')
        fields['active_conditions'] = [item.strip() for item in conditions if item.strip()]
    except (ValueError, TypeError, UnicodeDecodeError) as error:
        return JsonResponse({'error': str(error)}, status=400)

    protein = {
        field: fields[field]
        for field in (
            'name', 'full_name', 'family', 'uniprot_id', 'pdb_id', 'length_aa',
            'molecular_weight_kda', 'structure_type', 'disorder_level', 'localization',
            'log2_fc', 'adj_p_value', 'status', 'active_conditions', 'sequence', 'description',
        )
    }
    with PROTEINS_LOCK:
        records = read_proteins()
        if any(p['name'].casefold() == protein['name'].casefold() for p in records):
            return JsonResponse({'error': 'A protein with this name already exists'}, status=409)
        records.append(protein)
        write_proteins(records)
    return JsonResponse(api_record(protein), status=201)


@require_http_methods(['DELETE'])
def delete_protein(request):
    """Supprime une protéine identifiée par son nom."""
    if not is_local_request(request):
        return JsonResponse({'error': 'Editing is only available from this machine'}, status=403)
    name = request.GET.get('name', '')
    with PROTEINS_LOCK:
        records = read_proteins()
        remaining = [protein for protein in records if protein['name'] != name]
        if len(remaining) == len(records):
            return JsonResponse({'error': 'Protein not found'}, status=404)
        write_proteins(remaining)
    return JsonResponse({'deleted': name})



@require_GET
def get_rcsb_cif(request):
    """Récupère un fichier CIF depuis le serveur RCSB."""

    protein_id = request.GET.get('id', '0xxx').upper()

    url = f"https://files.rcsb.org/view/{protein_id}.cif"

    try:
        response = requests.get(url, timeout=10)
        response.raise_for_status()

    except requests.RequestException:
        return JsonResponse(
            {'error': 'Unable to retrieve CIF file from RCSB'},
            status=502
        )

    return HttpResponse(
        response.text,
        content_type='text/plain; charset=utf-8'
    )