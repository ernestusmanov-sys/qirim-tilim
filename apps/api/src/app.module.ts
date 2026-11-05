import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { AuthController } from "./auth/auth.controller";
import { AuthGuard } from "./auth/auth.guard";
import { LearnerGuard } from "./auth/learner.guard";
import { loadKeys } from "./auth/keys";
import { TokensService } from "./auth/tokens.service";
import { DbModule } from "./db/db.module";
import { HealthController } from "./health.controller";
import { JournalController } from "./journal/journal.controller";
import { LearnContentService } from "./learn/content.service";
import { DictionaryPackages } from "./learn/dictionary-packages.service";
import { AppVersionController, LearnContentController, MeController, SyncController } from "./learn/learner.controller";
import { SyncService } from "./learn/sync.service";
import { ExercisesController } from "./exercises/exercises.controller";
import { ExerciseViews } from "./exercises/exercise-views.service";
import { ExercisesService } from "./exercises/exercises.service";
import { GrammarService } from "./lessons/grammar.service";
import { LibraryController } from "./library/library.controller";
import { MediaController, PublicMediaController } from "./media/media.controller";
import { MediaService } from "./media/media.service";
import { LocalMediaStorage } from "./media/storage";
import { ReleasesController } from "./releases/releases.controller";
import { ReleasesService } from "./releases/releases.service";
import { LibraryService } from "./library/library.service";
import { LessonsController } from "./lessons/lessons.controller";
import { LessonsService } from "./lessons/lessons.service";
import { JournalService } from "./journal/journal.service";
import { ConflictsController } from "./conflicts/conflicts.controller";
import { CourseController } from "./course/course.controller";
import { CurriculumController } from "./curriculum/curriculum.controller";
import { CurriculumService } from "./curriculum/curriculum.service";
import { CourseService } from "./course/course.service";
import { ConflictsService } from "./conflicts/conflicts.service";
import { DictionaryController } from "./dictionary/dictionary.controller";
import { DictionaryService } from "./dictionary/dictionary.service";
import { ReviewController } from "./review/review.controller";
import { SourcesController } from "./sources/sources.controller";
import { SourcesService } from "./sources/sources.service";
import { ReviewService } from "./review/review.service";
import { UsersController } from "./users/users.controller";
import { UsersService } from "./users/users.service";

const keys = loadKeys();

@Module({
  imports: [
    DbModule,
    JwtModule.register({ privateKey: keys.privateKey, publicKey: keys.publicKey, signOptions: { algorithm: "RS256" } }),
  ],
  controllers: [HealthController, AuthController, ReviewController, DictionaryController, ConflictsController, SourcesController, JournalController, CourseController, LessonsController, LibraryController, ReleasesController, MediaController, PublicMediaController, ExercisesController,
    MeController, LearnContentController, SyncController, AppVersionController, CurriculumController, UsersController],
  providers: [AuthGuard, ReviewService, TokensService, DictionaryService, ConflictsService, SourcesService, JournalService, CourseService, LessonsService, GrammarService, LibraryService, ReleasesService, MediaService, LocalMediaStorage, ExercisesService, ExerciseViews,
    LearnerGuard, LearnContentService, DictionaryPackages, SyncService, CurriculumService, UsersService],
})
export class AppModule {}
