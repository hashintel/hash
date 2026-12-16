{# Explicit dependency list: dbt's parse phase must see every ref before graph is available. #}
{% macro export_models() %}
    {{ return({
        'entity': [
            'cp_makt', 'cp_kna1', 'cp_vbak', 'cp_marc', 'cp_mbew', 'cp_likp',
            'cp_vbap', 'cp_lips', 'cp_lfa1', 'cp_afko', 'cp_afpo', 'cp_ekko',
            'cp_ekpo', 'cp_matdoc', 'cp_stko', 'cp_stpo', 'cp_resb', 'cp_vttk',
            'cp_vttp', 'cp_t001w', 'cp_batch'
        ],
        'link': [
            'edge_vbak_kunnr_relates_to_customer',
            'edge_marc_matnr_relates_to_material',
            'edge_mbew_matnr_relates_to_material',
            'edge_likp_kunnr_relates_to_customer',
            'edge_vbap_vbeln_belongs_to_sales_order',
            'edge_vbap_matnr_relates_to_material',
            'edge_lips_vbeln_belongs_to_delivery',
            'edge_lips_matnr_relates_to_material',
            'edge_lips_vgpos_belongs_to_sales_order_item',
            'edge_afpo_aufnr_belongs_to_production_order',
            'edge_afpo_matnr_relates_to_material',
            'edge_ekko_lifnr_relates_to_vendor',
            'edge_ekpo_ebeln_belongs_to_purchase_order',
            'edge_ekpo_matnr_relates_to_material',
            'edge_matdoc_matnr_relates_to_material',
            'edge_matdoc_ebelp_belongs_to_purchase_order_item',
            'edge_matdoc_aufnr_belongs_to_production_order',
            'edge_bom_has_product', 'edge_stko_has_line_item',
            'edge_stpo_idnrk_relates_to_material',
            'edge_resb_aufnr_belongs_to_production_order',
            'edge_resb_matnr_relates_to_material',
            'edge_vttp_belongs_to_shipment',
            'edge_vttp_vbeln_transports_delivery',
            'edge_ekpo_werks_located_at_site', 'edge_afpo_dwerk_located_at_site',
            'edge_matdoc_werks_located_at_site', 'edge_lips_werks_located_at_site',
            'edge_resb_werks_located_at_site', 'edge_marc_werks_located_at_site',
            'edge_vbap_werks_located_at_site', 'edge_mcha_of_material',
            'edge_mcha_stored_at', 'edge_matdoc_records_batch',
            'edge_lips_delivers_batch', 'edge_afko_yields_batch'
        ]
    }) }}
{% endmacro %}
