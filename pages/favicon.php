<?php

/** @var rex_addon $this */

use Ynamite\ViteRex\Config;

if (!rex::getUser()->isAdmin()) {
    echo rex_view::error(rex_i18n::msg('viterex_no_permission'));
    return;
}

$form = rex_config_form::factory('viterex_addon');

$field = $form->addTextField('favicon_theme_color');
$field->setLabel(rex_i18n::msg('viterex_field_favicon_theme_color'));
$field->setAttribute('placeholder', '#rrggbb');
$field->getValidator()->add('match', rex_i18n::msg('viterex_field_favicon_theme_color_invalid'), '/^(?:#[0-9a-fA-F]{6})?$/D');

$field = $form->addTextField('favicon_fg_color');
$field->setLabel(rex_i18n::msg('viterex_field_favicon_fg_color'));
$field->setAttribute('placeholder', '#rrggbb');
$field->getValidator()->add('match', rex_i18n::msg('viterex_field_favicon_theme_color_invalid'), '/^(?:#[0-9a-fA-F]{6})?$/D');
$field->setNotice(rex_i18n::msg('viterex_field_favicon_fg_color_notice'));

$field = $form->addTextField('favicon_short_name');
$field->setLabel(rex_i18n::msg('viterex_field_favicon_short_name'));
$field->setAttribute('placeholder', (string) rex::getServerName());
$field->setNotice(rex_i18n::msg('viterex_field_favicon_short_name_notice'));

foreach (['desktop', 'dark', 'touch', 'manifest'] as $group) {
    $form->addFieldset(rex_i18n::msg('viterex_favicon_group_' . $group));
    $prefix = 'favicon_' . $group . '_';

    if ($group === 'dark') {
        $field = $form->addSelectField('favicon_dark_icon', Config::get('favicon_dark_icon'));
        $field->setLabel(rex_i18n::msg('viterex_field_favicon_dark_icon'));
        foreach (['none', 'regular', 'specific'] as $type) {
            $field->getSelect()->addOption(rex_i18n::msg('viterex_favicon_dark_' . $type), $type);
        }
        $field->getValidator()->add('notEmpty', rex_i18n::msg('viterex_field_favicon_selection_invalid'));
        $field->getValidator()->add('match', rex_i18n::msg('viterex_field_favicon_selection_invalid'), '/^(none|regular|specific)$/D');
        $field->setNotice(rex_i18n::msg('viterex_field_favicon_dark_icon_notice'));
    }

    $field = $form->addSelectField($prefix . 'type', Config::get($prefix . 'type'));
    $field->setLabel(rex_i18n::msg('viterex_field_favicon_type'));
    foreach (['none', 'background', 'brightness', 'invert'] as $type) {
        $field->getSelect()->addOption(rex_i18n::msg('viterex_favicon_type_' . $type), $type);
    }
    $field->getValidator()->add('notEmpty', rex_i18n::msg('viterex_field_favicon_selection_invalid'));
    $field->getValidator()->add('match', rex_i18n::msg('viterex_field_favicon_selection_invalid'), '/^(none|background|brightness|invert)$/D');

    $field = $form->addTextField($prefix . 'bg', Config::get($prefix . 'bg'));
    $field->setLabel(rex_i18n::msg('viterex_field_favicon_bg'));
    $field->setAttribute('placeholder', '#ffffff');
    $field->getValidator()->add('match', rex_i18n::msg('viterex_field_favicon_theme_color_invalid'), '/^(?:#[0-9a-fA-F]{6})?$/D');
    $field->setNotice(rex_i18n::msg('viterex_field_favicon_background_notice'));

    foreach (['radius' => 100, 'scale' => 100, 'brightness' => 200] as $key => $max) {
        $field = $form->addInputField('number', $prefix . $key, Config::get($prefix . $key), ['min' => 0, 'max' => $max, 'step' => 'any', 'required' => 'required']);
        $field->setLabel(rex_i18n::msg('viterex_field_favicon_' . $key));
        $message = rex_i18n::msg('viterex_field_favicon_percent_invalid', $max);
        $field->getValidator()->add('notEmpty', $message);
        $field->getValidator()->add('match', $message, '/^\d+(?:\.\d+)?$/D');
        $field->getValidator()->add('min', $message, 0);
        $field->getValidator()->add('max', $message, $max);
        $field->setNotice(rex_i18n::msg($key === 'brightness' ? 'viterex_field_favicon_brightness_notice' : 'viterex_field_favicon_background_notice'));
    }
}

$fragment = new rex_fragment();
$fragment->setVar('class', 'edit', false);
$fragment->setVar('title', rex_i18n::msg('viterex_section_favicon'), false);
$fragment->setVar('body', $form->getMessage() . $form->get(), false);
echo $fragment->parse('core/page/section.php');

// The Vite plugin reads favicon values from structure.json (see settings.php).
Config::syncStructureJson();
