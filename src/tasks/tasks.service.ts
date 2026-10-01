import { Injectable, NotFoundException} from '@nestjs/common';
import { CreateTaskDto } from './dto/create-task.dto.js';
import {UpdateTaskDto} from './dto/update-task.dto.js';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Task } from './task.entity.js';

@Injectable()
export class TasksService {
constructor(
    @InjectRepository(Task)
    private readonly taskRepository: Repository<Task>,
) {}

    async getTasks(): Promise<Task[]> {
        return this.taskRepository.find();
    }

    async getTaskById(id: number): Promise<Task> {
        const task = await this.taskRepository.findOne({ where: { id } });
        if (!task) {
            throw new NotFoundException(`Task with id ${id} not found`);
        }
        return task;
    }

    async createTask(dto: CreateTaskDto): Promise<Task> {
        const newTask = this.taskRepository.create(dto);
        return this.taskRepository.save(newTask);
    }

    async updateTask(id: number, dto: UpdateTaskDto): Promise<Task> {
        const task = await this.getTaskById(id);
        Object.assign(task, dto);
        return this.taskRepository.save(task);
    }

    async deleteTask(id: number): Promise<Task> {
        const task = await this.getTaskById(id);
        await this.taskRepository.remove(task);
        return task;
    }
}
