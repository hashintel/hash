SELECT
    "CODE",
    "LANGUAGE"
FROM (
    VALUES
    ('E', 'English'), ('EN', 'English'),
    ('D', 'German'), ('DE', 'German'),
    ('F', 'French'), ('FR', 'French'),
    ('S', 'Spanish'), ('ES', 'Spanish'),
    ('I', 'Italian'), ('IT', 'Italian'),
    ('P', 'Portuguese'), ('PT', 'Portuguese'),
    ('N', 'Dutch'), ('NL', 'Dutch'),
    ('J', 'Japanese'), ('JA', 'Japanese'),
    ('RU', 'Russian'), ('KO', 'Korean'), ('TH', 'Thai'),
    ('VI', 'Vietnamese'), ('RO', 'Romanian'), ('AR', 'Arabic'),
    ('HU', 'Hungarian'), ('TR', 'Turkish'), ('PL', 'Polish'), ('ZH', 'Chinese')
) AS t ("CODE", "LANGUAGE")
