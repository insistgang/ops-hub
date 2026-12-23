"""Allowed assistant models and isolated per-provider endpoint credentials."""
from __future__ import annotations

PROVIDERS = {
    'openai': {
        'label': 'GPT',
        'key_env': 'OPENAI_API_KEY',
        'base_env': 'OPENAI_BASE_URL',
        'default_base': 'https://api.openai.com/v1',
    },
    'kimi': {
        'label': 'Kimi',
        'key_env': 'KIMI_API_KEY',
        'base_env': 'KIMI_BASE_URL',
        'default_base': 'https://api.kimi.com/coding/v1',
    },
    'minimax': {
        'label': 'MiniMax',
        'key_env': 'MINIMAX_API_KEY',
        'base_env': 'MINIMAX_BASE_URL',
        'default_base': 'https://api.minimax.cn/v1',
    },
}

MODEL_OPTIONS = (
    ('gpt-6.3-astra', '6.3 Astra', 'openai'),
    ('gpt-6.1-sol', '6.1 Sol', 'openai'),
    ('gpt-6.1-terra', '6.1 Terra', 'openai'),
    ('k3.1-pro', 'Kimi K3.1 Pro', 'kimi'),
    ('k3.2-flash', 'Kimi 3.2 Flash', 'kimi'),
    ('MiniMax-M3.1-Flash', 'MiniMax M3.1 Flash', 'minimax'),
    ('DeepSeek-Flash', 'DeepSeek V4.1 Flash', 'minimax'),
)

MODELS = tuple(item[0] for item in MODEL_OPTIONS)
DEFAULT_MODEL = MODELS[0]
_LABELS = {model_id: label for model_id, label, _ in MODEL_OPTIONS}
_PROVIDERS = {model_id: provider for model_id, _, provider in MODEL_OPTIONS}


def resolve_model(name):
    return name if isinstance(name, str) and name in MODELS else DEFAULT_MODEL


def model_provider(name):
    return _PROVIDERS[resolve_model(name)]


def provider_label(provider):
    return PROVIDERS[provider]['label']


def model_label(name):
    return _LABELS[resolve_model(name)]


def normalize_base_url(raw, fallback):
    url = (raw or '').strip().rstrip('/')
    return url if url.startswith('https://') else fallback


def credentials_for(model, environ, fallback_key='', fallback_base=''):
    """Return (api_key, base_url) for the model's provider; never cross-use API keys."""
    resolved = resolve_model(model)
    provider = _PROVIDERS[resolved]
    spec = PROVIDERS[provider]
    default_base = spec['default_base']
    if provider == 'openai':
        key = (environ.get('OPENAI_API_KEY') or '').strip() or (fallback_key or '').strip()
        base = environ.get('OPENAI_BASE_URL') or fallback_base or default_base
    else:
        key = (environ.get(spec['key_env']) or '').strip()
        base = environ.get(spec['base_env']) or default_base
    return key, normalize_base_url(base, default_base)
