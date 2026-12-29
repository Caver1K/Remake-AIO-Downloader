<?php
function schema_example(): array {
	return json_decode('{
		"name": "Wii", "description": "", "icon": "", "visible": true, "zipName": "Wii-AIO", "sdCard": false, "shopBrowser": true, "shopTitle": "", "shopUrl": "", "shopProxy": false,
		"help": {"about": "", "presets": "", "downloads": "", "system": "", "model": "", "zip": "", "card": "", "extract": "", "backup": "", "end": "", "guideName": "", "guideUrl": "",
			"titles": {"about": "", "model": "", "presets": "", "downloads": "", "system": "", "zip": "", "card": "", "extract": "", "end": ""}, "hidden": [], "chapters": [], "next": {"title": "", "steps": []}},
		"models": [{"id": "wii", "name": "Wii"}],
		"sections": [{"id": "essentials", "name": "Essentials"}],
		"presets": [{"id": "standard", "name": "Standard Wii setup", "description": "", "zipName": "", "folder": "", "rules": {"mode": "keep-except", "patterns": [], "moves": []}, "items": ["usbloader-gx"]}],
		"items": [{
			"id": "usbloader-gx", "name": "USB Loader GX", "description": "", "icon": "",
			"section": "essentials", "card": "", "enabled": true, "models": [], "writesNand": false, "warning": "",
			"skipOuter": false, "folder": "", "filename": "",
			"sources": {"any": {"type": "osc", "slug": "usbloader_gx", "unpack": true}},
			"rules": {"mode": "keep-except", "patterns": [], "moves": []}
		}]
	}', true);
}
