-- Synthetic, connected example of the 23 Labs inputs the transformations use.
-- Run only against a fresh DuckLake catalog. No SAP account or Labs checkout.
CREATE SCHEMA bronze;

CREATE TABLE bronze.vbak AS
SELECT * FROM (
    VALUES
    ('1000000001', 'OR', 'C1', '20260105', 28701.22, '20260112', 'GBP'),
    ('1000000002', 'OR', 'C1', '20260106', 99.00, '20260113', 'EUR'),
    ('1000000003', 'OR', 'C1', '20260107', 10.00, '20260114', 'USD')
) AS orders (vbeln, auart, kunnr, erdat, netwr, vdatu, waerk);

-- The third order has no eligible item and must not reach the Graph.
CREATE TABLE bronze.vbap AS
SELECT * FROM (
    VALUES
    ('1000000001', '000010', '00042', '1000', 96, 'PC', 28701.22, 'GBP'),
    ('1000000002', '000010', '00042', '1000', 1, 'PC', 99.00, 'EUR')
) AS items (vbeln, posnr, matnr, werks, kwmeng, meins, netwr, waerk);

CREATE TABLE bronze.kna1 AS
SELECT
    'C1' AS kunnr,
    'Demo Customer' AS name1,
    'London' AS ort01,
    'E1' AS pstlz,
    'GB' AS land1,
    '20250101' AS erdat;
CREATE TABLE bronze.likp AS
SELECT
    'D1' AS vbeln,
    'C1' AS kunnr,
    '20260112' AS lfdat,
    'LF' AS lfart;
CREATE TABLE bronze.lips AS
SELECT
    'D1' AS vbeln,
    '000010' AS posnr,
    '00042' AS matnr,
    '1000' AS werks,
    96 AS lfimg;
CREATE TABLE bronze.vbfa AS
SELECT
    '1000000001' AS vbeln,
    '000010' AS posnn,
    'D1' AS vbeln_n,
    '000010' AS posnn_n,
    'J' AS vbtyp_n;
CREATE TABLE bronze.vttk AS
SELECT
    'S1' AS tknum,
    'UK' AS route,
    '20260110' AS erdat,
    '20260111' AS dttrg,
    '20260112' AS dtdis;
CREATE TABLE bronze.vttp AS
SELECT
    'S1' AS tknum,
    '001' AS tpnum,
    'D1' AS vbeln;

CREATE TABLE bronze.mara AS
SELECT
    '00042' AS matnr,
    'FERT' AS mtart,
    'A' AS matkl,
    'PC' AS meins;
CREATE TABLE bronze.makt AS
SELECT
    '00042' AS matnr,
    'E' AS spras,
    'Demo material' AS maktx;
CREATE TABLE bronze.marc AS
SELECT
    '00042' AS matnr,
    '1000' AS werks,
    'E' AS beskz,
    'A' AS dispo,
    1 AS bstmi,
    100 AS bstma,
    20 AS bstfe,
    2 AS bstrf,
    4 AS eisbe;
CREATE TABLE bronze.mbew AS
SELECT
    '00042' AS matnr,
    '1000' AS bwkey,
    'A' AS bklas,
    'S' AS vprsv,
    12 AS stprs,
    11 AS verpr,
    1 AS peinh;
CREATE TABLE bronze.t001w AS
SELECT
    '1000' AS werks,
    'Factory' AS name1,
    '1 Example Road' AS stras,
    'London' AS ort01,
    'GB' AS regio,
    'E1' AS pstlz,
    'GB' AS land1;

CREATE TABLE bronze.ekko AS
SELECT
    'P1' AS ebeln,
    'V1' AS lifnr,
    'NB' AS bsart,
    '1000' AS ekorg,
    '01' AS ekgrp,
    'GBP' AS waers,
    '20260102' AS bedat,
    '20260103' AS aedat;
CREATE TABLE bronze.ekpo AS
SELECT
    'P1' AS ebeln,
    '00010' AS ebelp,
    '00042' AS matnr,
    '1000' AS werks,
    12 AS menge,
    'PC' AS meins,
    '' AS loekz;
CREATE TABLE bronze.lfa1 AS
SELECT
    'V1' AS lifnr,
    'Demo Vendor' AS name1,
    '' AS loevm;

CREATE TABLE bronze.afko AS
SELECT
    'A1' AS aufnr,
    '00042' AS plnbez,
    '1000' AS werks,
    100 AS gamng,
    98 AS igmng,
    '20260101' AS gstrp;
CREATE TABLE bronze.resb AS
SELECT
    'A1' AS rsnum,
    '0001' AS rspos,
    '00042' AS matnr,
    '1000' AS werks,
    5 AS bdmng,
    3 AS enmng;
CREATE TABLE bronze.mast AS
SELECT
    '00042' AS matnr,
    '1000' AS werks,
    '1' AS stlan,
    'B1' AS stlnr,
    '01' AS stlal;
CREATE TABLE bronze.stko AS
SELECT
    'M' AS stlty,
    'B1' AS stlnr,
    '01' AS stlal,
    10 AS bmeng,
    'PC' AS bmein;
CREATE TABLE bronze.stpo AS
SELECT
    'M' AS stlty,
    'B1' AS stlnr,
    '01' AS stlal,
    1 AS stlkn,
    '00042' AS idnrk,
    2 AS menge,
    'PC' AS meins;
CREATE TABLE bronze.matdoc AS
SELECT
    'M1' AS mblnr,
    '2026' AS mjahr,
    '0001' AS zeile,
    '101' AS bwart,
    '00042' AS matnr,
    '1000' AS werks,
    'FG01' AS lgort,
    'BATCH1' AS charg,
    'S' AS shkzg,
    12 AS menge,
    'PC' AS meins,
    '20260102' AS budat,
    'C1' AS kunnr,
    'X1' AS xblnr,
    'A1' AS aufnr;
CREATE TABLE bronze.mcha AS
SELECT
    '00042' AS matnr,
    '1000' AS werks,
    'BATCH1' AS charg,
    '' AS lvorm,
    '20260101' AS ersda,
    '20270101' AS vfdat,
    12 AS clabs,
    3 AS cinsm,
    2 AS ceinm,
    1 AS cspem;
