-- Workspaces não marcam status nas issues dos repositórios do time (labels bayeux:* apareceriam para a empresa).
UPDATE `projetos` SET `status_na_issue` = 'nenhum' WHERE `tipo` = 'workspace';
