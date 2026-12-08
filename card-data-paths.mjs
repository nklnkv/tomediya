import {resolve} from 'node:path';

// The panel can run from a separate working directory for its accounts and jobs.
const project = resolve(import.meta.dirname,process.env.TOMEDIYA_DATA_DIR || '.');
export const publisherStateDirectory = resolve(project,process.env.PUBLISHER_STATE_DIR || '.publisher');
export const schedulePath = () => resolve(project,process.env.SCHEDULE_DB || '.publisher/schedule.sqlite');
export const posterOutputDirectory = resolve(project,process.env.POSTER_OUTPUT_DIR || 'outputs/posters');
export const templateDirectory = () => resolve(project,process.env.POSTER_TEMPLATE_DIR || 'assets/custom-poster-templates');
export const portraitDirectory = () => resolve(project,process.env.COMEDIANS_DIR || 'assets/comedians');
export const posterPhotoDirectory = resolve(project,'outputs/poster-photos');
