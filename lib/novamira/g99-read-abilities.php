<?php
/**
 * G99 read-only verification abilities for Novamira.
 *
 * Installed as wp-content/novamira-sandbox/g99-read-abilities.php on a client
 * site. Novamira's sandbox loader includes it on every request; it registers
 * WordPress Abilities that Novamira's MCP server lists, so the website build
 * tool (or a person) can read what WordPress really holds after an edit,
 * instead of guessing from the rendered page:
 *
 *   g99-read/deploy-status       which commit the g99 plugin last deployed, and how that went
 *   g99-read/menus               every menu as a tree (or one menu)
 *   g99-read/post                one post or page: status, template, featured image, Elementor info
 *   g99-read/posts               posts of a type, newest first (status, slug)
 *   g99-read/elementor-elements  Elementor elements of a document by id, by words, or by widget type
 *   g99-read/media               media library files by file name or title
 *   g99-read/render-check        are these words in the saved data, in Elementor's render, on the live page (cached and not)
 *
 * Every ability only reads. None takes PHP, a file path or a query from its
 * caller, and none returns a credential (the g99 plugin's settings hold an SSH
 * key; only the repository and branch are read from them).
 *
 * Callbacks are named functions so Novamira's read mode can trust them: the
 * novamira_read_mode_abilities filter below lists each one, marked optional, so
 * an administrator can allow them while read mode is on.
 *
 * Source of truth: website-build-tool lib/novamira/g99-read-abilities.php.
 */

if (!defined('ABSPATH')) {
    return;
}
if (defined('G99_READ_ABILITIES_VERSION')) {
    return;
}
define('G99_READ_ABILITIES_VERSION', '1.1.0');

// ---- shared helpers ---------------------------------------------------------------------

/** Who may read: anyone who can edit other people's content (drafts and settings included). */
function g99_read_permission($input = null): bool
{
    return current_user_can('edit_others_posts');
}

/** Visible words of an HTML string, entities decoded, whitespace folded. */
function g99_read_text($html): string
{
    // Tags become spaces first, so list items and table cells do not run together ("IVStem Cell").
    $s = (string) preg_replace('#<(script|style)\b[^>]*>.*?</\1>#is', ' ', (string) $html);
    $t = html_entity_decode((string) preg_replace('/<[^>]*>/', ' ', $s), ENT_QUOTES | ENT_HTML5, 'UTF-8');
    return trim((string) preg_replace('/\s+/u', ' ', $t));
}

/** Words compared fairly: case, curly quotes, dashes and non-breaking spaces. */
function g99_read_norm($s): string
{
    $t = mb_strtolower(g99_read_text($s), 'UTF-8');
    $t = str_replace(["\u{2018}", "\u{2019}", "\u{201A}", "\u{2032}", '`'], "'", $t);
    $t = str_replace(["\u{201C}", "\u{201D}", "\u{201E}", "\u{2033}"], '"', $t);
    $t = (string) preg_replace('/[\x{2012}-\x{2015}\x{2212}]/u', '-', $t);
    $t = str_replace("\u{00A0}", ' ', $t);
    return trim((string) preg_replace('/\s+/u', ' ', $t));
}

/** Read an option from the database, not a stale object cache. */
function g99_read_option(string $name)
{
    wp_cache_delete($name, 'options');
    wp_cache_delete('alloptions', 'options');
    return get_option($name, null);
}

/** Setting keys that never hold words a visitor reads. */
function g99_read_skip_key(string $key): bool
{
    return (bool) preg_match('/(^_|url$|^link|_link$|^image|_image$|^background|typography|_css|css_classes|^__|_id$|^id$|icon|color|size|width|height|position|align|margin|padding|border|shadow|animation|^motion_fx|^sticky|^hide_|^html_tag$|^header_size$|^layout|^content_width|^flex|^gap|^min_|^max_)/i', $key);
}

/** The words an Elementor element's settings hold, in order. */
function g99_read_element_words(array $settings): string
{
    $words = [];
    $walk = static function ($value, $key) use (&$walk, &$words): void {
        if (is_array($value)) {
            foreach ($value as $k => $v) {
                $walk($v, is_string($k) ? $k : (string) $key);
            }
            return;
        }
        if (!is_string($value) || g99_read_skip_key((string) $key)) {
            return;
        }
        $t = g99_read_text($value);
        if ($t === '' || mb_strlen($t) < 2 || preg_match('#^(https?:|/|\#|\{\{)#', $t) || is_numeric($t)) {
            return;
        }
        $words[] = $t;
    };
    foreach ($settings as $k => $v) {
        $walk($v, (string) $k);
    }
    return implode(' | ', $words);
}

/** One post from {id} or {path} or {slug, type}. */
function g99_read_resolve_post($input): ?WP_Post
{
    $input = is_array($input) ? $input : [];
    if (!empty($input['id'])) {
        $p = get_post((int) $input['id']);
        return $p instanceof WP_Post ? $p : null;
    }
    $types = array_values(array_diff(get_post_types(['public' => true]), ['attachment']));
    $types[] = 'elementor_library';
    if (!empty($input['path'])) {
        $path = '/' . trim((string) wp_parse_url((string) $input['path'], PHP_URL_PATH), '/') . '/';
        $id = url_to_postid(home_url($path));
        if ($id) {
            return get_post($id);
        }
        $p = get_page_by_path(trim($path, '/'), OBJECT, $types);
        if ($p instanceof WP_Post) {
            return $p;
        }
        $slug = basename(trim($path, '/'));
        $input['slug'] = $input['slug'] ?? $slug;
    }
    if (!empty($input['slug'])) {
        $found = get_posts([
            'name' => sanitize_title((string) $input['slug']),
            'post_type' => !empty($input['type']) ? sanitize_key((string) $input['type']) : $types,
            'post_status' => 'any',
            'numberposts' => 1,
            'suppress_filters' => true,
        ]);
        return $found ? $found[0] : null;
    }
    return null;
}

/** A post's Elementor data as an array, or null. */
function g99_read_elementor_data(int $post_id): ?array
{
    $raw = get_post_meta($post_id, '_elementor_data', true);
    if (is_array($raw)) {
        return $raw;
    }
    if (!is_string($raw) || $raw === '') {
        return null;
    }
    $data = json_decode($raw, true);
    return is_array($data) ? $data : null;
}

// ---- abilities --------------------------------------------------------------------------

function g99_read_deploy_status($input = null)
{
    $settings = g99_read_option('g99_control_settings');
    $job = g99_read_option('g99_control_job');
    $gh = g99_read_option('g99_control_github_deploy_status');
    // The signature is "commit|state|step|..." or "already-on-site|commit"; take the state word.
    $sig = is_array($gh) ? explode('|', (string) ($gh['signature'] ?? '')) : [];
    $state = '';
    foreach ($sig as $part) {
        if (preg_match('/^(success|failure|failed|error|pending|queued|running|in_progress|cancelled|already-on-site)$/i', $part)) {
            $state = strtolower($part);
            break;
        }
    }
    return [
        // The build tool reads this to know when to install a newer copy of this file.
        'abilities_version' => G99_READ_ABILITIES_VERSION,
        'plugin_present' => is_array($settings),
        'repo' => is_array($settings) ? (string) ($settings['repo_full_name'] ?? '') : '',
        'branch' => is_array($settings) ? (string) ($settings['branch'] ?? '') : '',
        'last_deployed_sha' => (string) g99_read_option('g99_control_last_deployed_sha'),
        'deploy' => is_array($job) ? array_intersect_key($job, array_flip(['id', 'type', 'status', 'step', 'commit', 'error', 'started_at', 'finished_at', 'at'])) : null,
        'github_status' => is_array($gh) ? [
            'commit' => (string) ($gh['commit'] ?? ''),
            'state' => $state,
            'at' => isset($gh['at']) ? gmdate('c', (int) $gh['at']) : '',
            'error' => (string) ($gh['error'] ?? ''),
        ] : null,
        'checked_at' => gmdate('c'),
    ];
}

function g99_read_menus($input = null)
{
    $input = is_array($input) ? $input : [];
    $want = strtolower(trim((string) ($input['menu'] ?? '')));
    $locations = get_nav_menu_locations();
    $menus = [];
    foreach (wp_get_nav_menus() as $m) {
        if ($want !== '' && !in_array($want, [strtolower($m->slug), strtolower($m->name), (string) $m->term_id], true)) {
            continue;
        }
        $items = wp_get_nav_menu_items($m->term_id, ['update_post_term_cache' => false]) ?: [];
        $kids = [];
        foreach ($items as $it) {
            $kids[(int) $it->menu_item_parent][] = $it;
        }
        $build = static function (int $parent) use (&$build, &$kids): array {
            $rows = [];
            foreach ($kids[$parent] ?? [] as $it) {
                $row = [
                    'id' => (int) $it->ID,
                    'title' => g99_read_text($it->title),
                    'url' => (string) $it->url,
                    'order' => (int) $it->menu_order,
                    'object' => (string) $it->object,
                    'object_id' => (int) $it->object_id,
                ];
                $children = $build((int) $it->ID);
                if ($children) {
                    $row['children'] = $children;
                }
                $rows[] = $row;
            }
            return $rows;
        };
        $menus[] = [
            'id' => (int) $m->term_id,
            'name' => $m->name,
            'slug' => $m->slug,
            'locations' => array_keys(array_filter($locations, static fn($id) => (int) $id === (int) $m->term_id)),
            'item_count' => count($items),
            'items' => $build(0),
        ];
    }
    return ['menus' => $menus];
}

function g99_read_post($input = null)
{
    $p = g99_read_resolve_post($input);
    if (!$p) {
        return new WP_Error('g99_read_not_found', 'No post or page matches that id, path or slug.');
    }
    $thumb = (int) get_post_thumbnail_id($p);
    $data = get_post_meta($p->ID, '_elementor_data', true);
    return [
        'id' => (int) $p->ID,
        'type' => $p->post_type,
        'status' => $p->post_status,
        'slug' => $p->post_name,
        'title' => g99_read_text($p->post_title),
        'link' => (string) get_permalink($p),
        'modified_gmt' => $p->post_modified_gmt,
        'parent' => (int) $p->post_parent,
        'template' => (string) get_page_template_slug($p),
        'featured_image' => $thumb ? [
            'id' => $thumb,
            'url' => (string) wp_get_attachment_url($thumb),
            'file' => basename((string) get_attached_file($thumb)),
        ] : null,
        'elementor' => [
            'edit_mode' => (string) get_post_meta($p->ID, '_elementor_edit_mode', true),
            'template_type' => (string) get_post_meta($p->ID, '_elementor_template_type', true),
            'version' => (string) get_post_meta($p->ID, '_elementor_version', true),
            'data_bytes' => is_string($data) ? strlen($data) : 0,
        ],
    ];
}

function g99_read_posts($input = null)
{
    $input = is_array($input) ? $input : [];
    $type = sanitize_key((string) ($input['type'] ?? 'post'));
    $status = (string) ($input['status'] ?? 'any');
    $limit = min(200, max(1, (int) ($input['limit'] ?? 50)));
    $q = [
        'post_type' => $type,
        'post_status' => $status === 'any' ? 'any' : array_map('sanitize_key', explode(',', $status)),
        'numberposts' => $limit,
        'orderby' => 'modified',
        'order' => 'DESC',
        'suppress_filters' => true,
    ];
    if (!empty($input['search'])) {
        $q['s'] = (string) $input['search'];
    }
    $rows = [];
    foreach (get_posts($q) as $p) {
        $rows[] = [
            'id' => (int) $p->ID,
            'slug' => $p->post_name,
            'title' => g99_read_text($p->post_title),
            'status' => $p->post_status,
            'modified_gmt' => $p->post_modified_gmt,
        ];
    }
    return ['type' => $type, 'count' => count($rows), 'posts' => $rows];
}

function g99_read_elementor_elements($input = null)
{
    $input = is_array($input) ? $input : [];
    $post_id = (int) ($input['post_id'] ?? 0);
    if (!$post_id && (!empty($input['path']) || !empty($input['slug']))) {
        $p = g99_read_resolve_post($input);
        $post_id = $p ? (int) $p->ID : 0;
    }
    if (!$post_id || !get_post($post_id)) {
        return new WP_Error('g99_read_not_found', 'Give post_id (or path or slug) of a post, page or Elementor template.');
    }
    $data = g99_read_elementor_data($post_id);
    if ($data === null) {
        return new WP_Error('g99_read_no_elementor', 'This post has no Elementor data.');
    }
    $ids = array_values(array_filter(array_map('strval', (array) ($input['ids'] ?? []))));
    $text = g99_read_norm((string) ($input['text'] ?? ''));
    $widget = (string) ($input['widget_type'] ?? '');
    if (!$ids && $text === '' && $widget === '') {
        return new WP_Error('g99_read_bad_input', 'Give ids, text or widget_type.');
    }
    $with_settings = ($input['include_settings'] ?? true) !== false;
    $keys = array_values(array_filter(array_map('strval', (array) ($input['settings_keys'] ?? []))));
    $limit = min(100, max(1, (int) ($input['limit'] ?? 25)));

    $matches = [];
    $templates = [];
    $found = [];
    $total = 0;
    $walk = static function (array $elements, array $path) use (&$walk, &$matches, &$templates, &$found, &$total, $ids, $text, $widget, $with_settings, $keys, $limit): void {
        foreach ($elements as $e) {
            if (!is_array($e)) {
                continue;
            }
            $total++;
            $id = (string) ($e['id'] ?? '');
            $settings = is_array($e['settings'] ?? null) ? $e['settings'] : [];
            $type = (string) ($e['widgetType'] ?? $e['elType'] ?? '');
            if (($e['widgetType'] ?? '') === 'template' && !empty($settings['template_id'])) {
                $templates[] = ['element_id' => $id, 'template_id' => (int) $settings['template_id']];
            }
            $words = g99_read_element_words($settings);
            $hit = $ids ? in_array($id, $ids, true)
                : (($text === '' || str_contains(g99_read_norm($words), $text)) && ($widget === '' || $type === $widget));
            if ($hit) {
                $found[] = $id;
                if (count($matches) < $limit) {
                    $row = [
                        'id' => $id,
                        'elType' => (string) ($e['elType'] ?? ''),
                        'widgetType' => (string) ($e['widgetType'] ?? ''),
                        'path' => $path,
                        'text' => mb_substr($words, 0, 2000),
                    ];
                    if ($with_settings) {
                        $row['settings'] = $keys ? array_intersect_key($settings, array_flip($keys)) : $settings;
                    }
                    $matches[] = $row;
                }
            }
            if (!empty($e['elements']) && is_array($e['elements'])) {
                $walk($e['elements'], array_merge($path, [$id]));
            }
        }
    };
    $walk($data, []);
    return [
        'post_id' => $post_id,
        'elements_total' => $total,
        'match_count' => count($found),
        'matches' => $matches,
        'missing_ids' => array_values(array_diff($ids, $found)),
        'templates' => $templates,
    ];
}

function g99_read_media($input = null)
{
    global $wpdb;
    $input = is_array($input) ? $input : [];
    $search = trim((string) ($input['search'] ?? ''));
    $limit = min(100, max(1, (int) ($input['limit'] ?? 20)));
    if ($search !== '') {
        $like = '%' . $wpdb->esc_like($search) . '%';
        $ids = $wpdb->get_col($wpdb->prepare(
            "SELECT p.ID FROM {$wpdb->posts} p LEFT JOIN {$wpdb->postmeta} m ON m.post_id = p.ID AND m.meta_key = '_wp_attached_file'
             WHERE p.post_type = 'attachment' AND (m.meta_value LIKE %s OR p.post_title LIKE %s)
             ORDER BY p.post_date DESC LIMIT %d",
            $like,
            $like,
            $limit,
        ));
    } else {
        $ids = get_posts(['post_type' => 'attachment', 'post_status' => 'inherit', 'numberposts' => $limit, 'fields' => 'ids', 'suppress_filters' => true]);
    }
    $rows = [];
    foreach ($ids as $id) {
        $id = (int) $id;
        $meta = wp_get_attachment_metadata($id);
        $rows[] = [
            'id' => $id,
            'title' => g99_read_text(get_the_title($id)),
            'file' => basename((string) get_attached_file($id)),
            'url' => (string) wp_get_attachment_url($id),
            'mime' => (string) get_post_mime_type($id),
            'alt' => (string) get_post_meta($id, '_wp_attachment_image_alt', true),
            'width' => is_array($meta) ? (int) ($meta['width'] ?? 0) : 0,
            'height' => is_array($meta) ? (int) ($meta['height'] ?? 0) : 0,
            'uploaded_gmt' => (string) get_post_field('post_date_gmt', $id),
        ];
    }
    return ['count' => count($rows), 'media' => $rows];
}

/** Fetch the live page, once as a visitor would and once past the page cache. */
function g99_read_fetch(string $url, bool $bust): array
{
    $target = $bust ? add_query_arg('g99nocache', (string) wp_rand(100000, 999999), $url) : $url;
    $r = wp_remote_get($target, [
        'timeout' => 20,
        'redirection' => 3,
        'headers' => $bust ? ['Cache-Control' => 'no-cache', 'Pragma' => 'no-cache'] : [],
        'user-agent' => 'G99-Verify/' . G99_READ_ABILITIES_VERSION,
    ]);
    if (is_wp_error($r)) {
        return ['error' => $r->get_error_message(), 'body' => ''];
    }
    $headers = [];
    foreach (['x-litespeed-cache', 'cf-cache-status', 'age', 'x-cache'] as $h) {
        $v = wp_remote_retrieve_header($r, $h);
        if ($v !== '') {
            $headers[$h] = is_array($v) ? implode(', ', $v) : (string) $v;
        }
    }
    return ['status' => (int) wp_remote_retrieve_response_code($r), 'cache' => $headers, 'body' => (string) wp_remote_retrieve_body($r)];
}

function g99_read_render_check($input = null)
{
    $input = is_array($input) ? $input : [];
    $p = g99_read_resolve_post($input);
    if (!$p) {
        return new WP_Error('g99_read_not_found', 'No post or page matches that id, path or slug.');
    }
    $texts = array_slice(array_values(array_filter(array_map('strval', (array) ($input['texts'] ?? [])), static fn($t) => trim($t) !== '')), 0, 10);
    if (!$texts) {
        return new WP_Error('g99_read_bad_input', 'Give texts: the words to look for (up to 10).');
    }

    $data = g99_read_elementor_data((int) $p->ID);
    $saved = $data !== null ? '' : g99_read_norm($p->post_content);
    if ($data !== null) {
        $all = [];
        array_walk_recursive($data, static function ($v) use (&$all): void {
            if (is_string($v)) {
                $all[] = $v;
            }
        });
        $saved = g99_read_norm(implode(' ', $all));
    }

    $render = '';
    $render_error = '';
    try {
        if ($data !== null && class_exists('\Elementor\Plugin') && isset(\Elementor\Plugin::$instance->frontend)) {
            $render = (string) \Elementor\Plugin::$instance->frontend->get_builder_content((int) $p->ID, false);
        } else {
            $render = (string) apply_filters('the_content', $p->post_content);
        }
    } catch (\Throwable $e) {
        $render_error = $e->getMessage();
    }
    $rendered = g99_read_norm($render);

    $link = (string) get_permalink($p);
    $live = $p->post_status === 'publish' ? g99_read_fetch($link, false) : ['error' => 'not published', 'body' => ''];
    $fresh = $p->post_status === 'publish' ? g99_read_fetch($link, true) : ['error' => 'not published', 'body' => ''];
    $live_text = g99_read_norm($live['body']);
    $fresh_text = g99_read_norm($fresh['body']);

    $results = [];
    foreach ($texts as $t) {
        $n = g99_read_norm($t);
        $row = [
            'text' => $t,
            'in_saved_data' => $n !== '' && str_contains($saved, $n),
            'in_render' => $render_error === '' ? ($n !== '' && str_contains($rendered, $n)) : null,
            'on_live_page' => empty($live['error']) ? ($n !== '' && str_contains($live_text, $n)) : null,
            'on_live_page_uncached' => empty($fresh['error']) ? ($n !== '' && str_contains($fresh_text, $n)) : null,
        ];
        $row['reading'] = !$row['in_saved_data']
            ? ($row['on_live_page_uncached'] ? 'not in this document, but on the page (a header, footer or other template shows it)' : 'not saved in WordPress')
            : ($row['in_render'] === false ? 'saved, but Elementor does not render it (hidden element or bad data)'
            : ($row['on_live_page_uncached'] === false ? 'rendered, but the page visitors get does not show it (another template, redirect or server cache)'
            : ($row['on_live_page'] === false ? 'live only past the cache: the cached page is stale' : 'on the live page')));
        $results[] = $row;
    }
    return [
        'post_id' => (int) $p->ID,
        'link' => $link,
        'status' => $p->post_status,
        'render_error' => $render_error,
        'live' => array_diff_key($live, ['body' => 1]),
        'live_uncached' => array_diff_key($fresh, ['body' => 1]),
        'results' => $results,
    ];
}

// ---- registration -----------------------------------------------------------------------

/** Ability name => registration args (without the shared ones). */
function g99_read_ability_defs(): array
{
    $post_ref = [
        'id' => ['type' => 'integer', 'description' => 'Post ID.'],
        'path' => ['type' => 'string', 'description' => 'Path or URL on this site, e.g. /services/concierge-medicine/.'],
        'slug' => ['type' => 'string', 'description' => 'Post slug (with type, when it is ambiguous).'],
        'type' => ['type' => 'string', 'description' => 'Post type for slug, e.g. page, post, astra-portfolio, elementor_library.'],
    ];
    return [
        'g99-read/deploy-status' => [
            'label' => 'G99: deploy status',
            'description' => 'Which Git commit the g99 plugin last deployed to this site, the state of the latest deploy, and the repository and branch it deploys from. Read-only.',
            'execute_callback' => 'g99_read_deploy_status',
            'input_schema' => ['type' => 'object'],
            'guidance' => 'Check this first: a change is only on the site once last_deployed_sha is its commit (or later).',
        ],
        'g99-read/menus' => [
            'label' => 'G99: menus',
            'description' => 'Every navigation menu (or one, by name, slug or id) as a tree: each item with title, URL, order and children. Read-only.',
            'execute_callback' => 'g99_read_menus',
            'input_schema' => ['type' => 'object', 'properties' => ['menu' => ['type' => 'string', 'description' => 'Menu name, slug or id. Empty for all menus.']], 'additionalProperties' => false],
            'guidance' => 'Use to verify menu edits: order, items under a parent, removed and added items.',
        ],
        'g99-read/post' => [
            'label' => 'G99: post',
            'description' => 'One post, page, portfolio item or Elementor template by id, path or slug: status, link, template, featured image and Elementor document info. Read-only.',
            'execute_callback' => 'g99_read_post',
            'input_schema' => ['type' => 'object', 'properties' => $post_ref, 'additionalProperties' => false],
            'guidance' => 'Use to check a page exists, is published, and which featured image it uses.',
        ],
        'g99-read/posts' => [
            'label' => 'G99: posts',
            'description' => 'Posts of one type, most recently modified first, with status and slug. Read-only.',
            'execute_callback' => 'g99_read_posts',
            'input_schema' => ['type' => 'object', 'properties' => [
                'type' => ['type' => 'string', 'description' => 'Post type (default post).'],
                'status' => ['type' => 'string', 'description' => 'any (default), or a comma list: publish,draft,pending,private,future,trash.'],
                'search' => ['type' => 'string', 'description' => 'Words to search for.'],
                'limit' => ['type' => 'integer', 'description' => '1-200, default 50.'],
            ], 'additionalProperties' => false],
            'guidance' => 'Use to check which blog posts are published or drafted.',
        ],
        'g99-read/elementor-elements' => [
            'label' => 'G99: Elementor elements',
            'description' => 'Elementor elements of one document (page, post, portfolio item or template) by element ids, by words they show, or by widget type: id, type, ancestors, their words and settings, plus the templates the document embeds. Read-only.',
            'execute_callback' => 'g99_read_elementor_elements',
            'input_schema' => ['type' => 'object', 'properties' => [
                'post_id' => ['type' => 'integer', 'description' => 'Document ID (or give path / slug + type).'],
                'path' => $post_ref['path'],
                'slug' => $post_ref['slug'],
                'type' => $post_ref['type'],
                'ids' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'Element ids to return.'],
                'text' => ['type' => 'string', 'description' => 'Return elements whose words contain this.'],
                'widget_type' => ['type' => 'string', 'description' => 'Return elements of this widget or element type, e.g. nav-menu, heading, container.'],
                'include_settings' => ['type' => 'boolean', 'description' => 'Include settings (default true).'],
                'settings_keys' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'Only these setting keys.'],
                'limit' => ['type' => 'integer', 'description' => '1-100, default 25.'],
            ], 'additionalProperties' => false],
            'guidance' => 'Use to verify an Elementor edit: the element ids from the change, or the new words.',
        ],
        'g99-read/media' => [
            'label' => 'G99: media',
            'description' => 'Media library files whose file name or title contains the search words (or the newest): id, file, URL, size, alt text. Read-only.',
            'execute_callback' => 'g99_read_media',
            'input_schema' => ['type' => 'object', 'properties' => [
                'search' => ['type' => 'string', 'description' => 'Part of the file name or title.'],
                'limit' => ['type' => 'integer', 'description' => '1-100, default 20.'],
            ], 'additionalProperties' => false],
            'guidance' => 'Use before saying a picture is not available: look it up by file name.',
        ],
        'g99-read/render-check' => [
            'label' => 'G99: render check',
            'description' => 'For up to 10 pieces of text, whether each is in the document\'s saved data, in Elementor\'s server render, on the live page as visitors get it, and on the live page past the cache, with a plain reading of where it stops. Read-only.',
            'execute_callback' => 'g99_read_render_check',
            'input_schema' => ['type' => 'object', 'properties' => $post_ref + [
                'texts' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'Words to look for (up to 10).'],
            ], 'required' => ['texts'], 'additionalProperties' => false],
            'guidance' => 'Use when an edit is in Git but not on the live page: tells data, render and cache apart.',
        ],
    ];
}

function g99_read_register_category(): void
{
    if (!function_exists('wp_register_ability_category')) {
        return;
    }
    wp_register_ability_category('g99-read', [
        'label' => 'G99 verification (read-only)',
        'description' => 'Read what WordPress holds after a website build tool edit: deploys, menus, posts, Elementor elements, media, and whether words reach the live page.',
    ]);
}

function g99_read_register_abilities(): void
{
    if (!function_exists('wp_register_ability')) {
        return;
    }
    foreach (g99_read_ability_defs() as $name => $def) {
        unset($def['guidance']);
        // A call with no input arrives as null; the default lets it validate as an empty object.
        $def['input_schema'] += ['default' => []];
        wp_register_ability($name, $def + [
            'category' => 'g99-read',
            'permission_callback' => 'g99_read_permission',
            'meta' => [
                'annotations' => ['readonly' => true, 'destructive' => false, 'idempotent' => true],
                'show_in_rest' => true,
                'mcp' => ['public' => true, 'type' => 'tool'],
            ],
        ]);
    }
}

/** Offer the abilities to Novamira's read mode, for an administrator to allow. */
function g99_read_mode_allowlist($abilities)
{
    if (!is_array($abilities)) {
        return $abilities;
    }
    foreach (g99_read_ability_defs() as $name => $def) {
        $abilities[$name] = [
            'execute' => $def['execute_callback'],
            'permission' => 'g99_read_permission',
            'guidance' => $def['guidance'],
            'optional' => true,
        ];
    }
    return $abilities;
}

add_action('wp_abilities_api_categories_init', 'g99_read_register_category');
add_action('wp_abilities_api_init', 'g99_read_register_abilities');
add_filter('novamira_read_mode_abilities', 'g99_read_mode_allowlist');
