import { Test, TestingModule } from '@nestjs/testing';
import { TasksService } from './tasks.service.js';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Task } from './task.entity.js';

describe('TasksService', () => {
  let service: TasksService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TasksService,
        { provide: getRepositoryToken(Task), useValue: {} },
      ],
    }).compile();

    service = module.get<TasksService>(TasksService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
